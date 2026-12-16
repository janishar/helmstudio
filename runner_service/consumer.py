"""cmd.run.execute deliveries from the durable consumer runner-<host>-<env>, one at a time.

- invalid (contract, owner prefix, or a graph that does not fit this runner's node schemas) → copied to
  dlq.<subject>, reported failed when it still names its run and session, `term`;
- cancel key already written → cancelled;
- else running → the graph (KV cancels watched; `in_progress` every HEARTBEAT s) → succeeded (with the
  resolved seed), failed with a plain error, or cancelled;
- a node that passes no cancel point for its stage's stall limit is reported failed, the command acked, and the
  process exits (a GPU thread cannot be stopped; its supervisor restarts it);
- the terminal status goes after the after-run policy and a hosts key listing what stays resident (studio's GPU
  gate frees the host on that status and reads the key: it must not see a run end before its loads);
- the command is always acked after the terminal status (a run is delivered once: studio, not redelivery,
  retries it). A shutdown stops the run at its next cancel point and reports it failed."""

import asyncio
import contextlib
import hashlib
import logging
import mimetypes
import os
import time
from pathlib import Path

from core import graph
from core.graph import GPU, Cache, Cancelled, Ctx, RunError
from messaging import cancels
from messaging.delivery import dead_letter, decode
from messaging.hosts import Host
from messaging.publisher import RunEvents

log = logging.getLogger(__name__)

ACK_WAIT = 30  # seconds
HEARTBEAT = 10  # seconds between in_progress() while a run executes
SHUTDOWN = "the runner shut down during the run"
STALLED = 70  # exit status after a stall
SAVING = 2  # seconds an output upload runs before its progress says "saving"
CONTENT_TYPES = {"wav": "audio/wav"}  # the contract's type (mimetypes says audio/x-wav)
# API 1.170: a score's exports, by evt.run.output score field: (extension, content type)
SCORE_FILES = {"midi": ("mid", "audio/midi"), "musicxml": ("musicxml", "application/vnd.recordare.musicxml+xml")}


class Consumer:
    """Runs this runner's commands and knows the one in progress."""

    def __init__(
        self,
        *,
        js,
        store,
        cancels_kv,
        host: Host,
        impls: dict,
        node_schemas: dict,
        residency=None,
        device: str = "cpu",
        after_run: str = "keep_warm",
        loras=None,
    ) -> None:
        self.js, self.store, self.cancels_kv, self.host = js, store, cancels_kv, host
        self.impls, self.node_schemas = impls, node_schemas
        self.residency, self.device, self.after_run = residency, device, after_run
        self.loras = loras  # the host's core.lora.Library
        self.cache = Cache()
        if residency is not None:
            residency.on_short.append(self.cache.shed)
        self.stopping = False  # set on SIGTERM: the run stops at its next cancel point
        self.cancel_requested = False  # the current run's cancel key was written
        self.ctx: Ctx | None = None  # the run in progress
        self.stalled = False
        self.idle_since = time.monotonic()
        self.exit = os._exit  # tests replace it

    def check(self) -> None:
        """A cancel point of the current run."""
        if self.stopping:
            raise RunError(SHUTDOWN)
        if self.cancel_requested:
            raise Cancelled

    def _on_cancel(self) -> None:
        self.cancel_requested = True

    async def handle(self, msg) -> None:
        """Validate one delivery, run it, ack it; or dead-letter, report and term it."""
        cmd, errs = decode(msg, "cmd.run.execute", "run command")
        if not errs:
            errs = graph.validate(cmd["data"]["workflow"]["nodes"], self.node_schemas)
        if errs:
            await self.reject(msg, cmd, errs)
            return
        try:
            await self.run(msg, cmd)
        except Exception:
            log.exception("run %s: could not report its end", cmd["job_id"])
        if self.stalled:  # the watchdog acked it
            return
        try:
            await msg.ack_sync()
        except Exception:
            log.exception("run %s: ack failed", cmd["job_id"])

    async def reject(self, msg, cmd, errs: list[str]) -> None:
        """Dead-letter an invalid command, report its run failed when it still names one, term it."""

        async def report() -> None:
            try:
                await RunEvents(self.js, cmd).status("failed", "rejected: " + "; ".join(errs[:3]))
            except Exception:
                log.warning("could not report rejected run %s failed", cmd.get("job_id"), exc_info=True)

        named = isinstance(cmd, dict) and cmd.get("type") == "cmd.run.execute"
        await dead_letter(self.js, msg, errs, report if named else None)

    async def run(self, msg, cmd: dict) -> None:
        """Execute one valid command and publish its events, terminal status included."""
        run_id, data = cmd["job_id"], cmd["data"]
        events = RunEvents(self.js, cmd)
        self.cancel_requested = False
        self.host.run_id, self.host.attempt = run_id, data["attempt"]
        if self.residency is not None:  # what the host's other envs leave (the hand-over); done() drops it
            self.residency.cap = data.get("budget_gb")
        await self.host.put()
        stop_watch = None
        nodes, resolved = graph.resolve(data["workflow"]["nodes"], self.node_schemas)
        ctx = self.ctx = Ctx(
            progress=events.progress,
            output=None,
            check=self.check,
            owner=cmd["owner_id"],
            residency=self.residency,
            device=self.device,
        )
        ctx.seed = resolved.get("seed")
        ctx.run_id, ctx.budget_gb = run_id, data.get("budget_gb")
        ctx.fetch = self.store.get
        ctx.store = self.store
        ctx.loras = self.loras
        beat = asyncio.create_task(self._in_progress(msg, events))
        end = None  # the terminal status (status, error, resolved[, answer]), sent in `finally` once the hosts key is current
        try:
            if await cancels.requested(self.cancels_kv, run_id):
                await events.status("cancelled")
                return
            stop_watch = await cancels.watch(self.cancels_kv, run_id, self._on_cancel)
            await events.status("running")
            log.info("run %s: running (seed %s)", run_id, ctx.seed)

            async def output(index: int, body: bytes, *, ext: str, poster=None, last=None, thumb=None, svg=None,
                             score=None, state=None, **meta) -> None:  # fmt: skip
                key = f"{data['output_prefix']}{index}.{ext}"

                async def upload() -> None:
                    # API 1.48: <prefix><n>.thumb.webp first (README, Thumbnails)
                    if thumb is not None:
                        tkey, (webp, tw, th) = f"{data['output_prefix']}{index}.thumb.webp", thumb
                        await self.store.put(tkey, webp, "image/webp")
                        meta["thumb"] = {"key": tkey, "width": tw, "height": th, "bytes": len(webp)}
                    if svg is not None:  # API 1.153: <prefix><n>.svg first (README, Image to SVG)
                        skey = f"{data['output_prefix']}{index}.svg"
                        await self.store.put(skey, svg, "image/svg+xml")
                        meta.update(format="svg", svg={"key": skey, "bytes": len(svg)})
                    if score is not None:  # API 1.162: <prefix><n>.abc first (README, YuE2 songs)
                        akey, (abc, plan, *files) = f"{data['output_prefix']}{index}.abc", score
                        await self.store.put(akey, abc, "text/plain; charset=utf-8")
                        meta["score"] = {"key": akey, "bytes": len(abc), "plan": plan}
                        # API 1.170: its MIDI and MusicXML exports (README, ACE Music songs)
                        for name, file in (files[0] if files else {}).items():
                            fkey = f"{data['output_prefix']}{index}.{SCORE_FILES[name][0]}"
                            await self.store.put(fkey, file, SCORE_FILES[name][1])
                            meta["score"][name] = {"key": fkey, "bytes": len(file)}
                    if state is not None:  # API 1.170: <prefix><n>.state.zip first (README, ACE Music songs)
                        skey = f"{data['output_prefix']}{index}.state.zip"
                        await self.store.put(skey, state, "application/zip")
                        meta["state"] = {"key": skey, "bytes": len(state)}
                    # a video: its poster and last frame first, <prefix><n>.{poster,last}.png at the video's size
                    for name, png in (("poster", poster), ("last", last)):
                        if png is not None:
                            pkey = f"{data['output_prefix']}{index}.{name}.png"
                            await self.store.put(pkey, png, "image/png")
                            meta["video"] = meta["video"] | {name: {"key": pkey, "width": meta["width"],
                                                                    "height": meta["height"], "bytes": len(png)}}  # fmt: skip
                    ctype = CONTENT_TYPES.get(ext) or mimetypes.types_map[f".{ext}"]
                    if isinstance(body, Path):  # API 1.136: a file on disk (a code shot), streamed in parts
                        sizes.append((await self.store.upload(key, body, ctype, stop=lambda: self.cancel_requested))[0])
                    else:
                        await self.store.put(key, body, ctype)

                # an upload still going after SAVING s says so: progress step 1 of 1, phase "saving" (a slow link)
                sizes: list[int] = []
                up = asyncio.create_task(upload())
                if not (await asyncio.wait({up}, timeout=SAVING))[0]:
                    try:
                        await events.progress(ctx.node, 1, 1, "saving")
                    except Exception:
                        log.warning("run %s: could not report saving", run_id, exc_info=True)
                await up
                if sizes:  # a file: no md5 of it here (studio hashes the take when it is first used)
                    await events.output(index=index, key=key, bytes=sizes[0], seed=ctx.seed, **meta)
                    return
                # the S3 ETag of this single-part PUT, off the loop (a large body takes a while)
                etag = await asyncio.to_thread(lambda: hashlib.md5(body).hexdigest())
                await events.output(index=index, key=key, bytes=len(body), etag=etag, seed=ctx.seed, **meta)

            ctx._output = output
            try:
                await graph.run(nodes, self.impls, self.node_schemas, ctx, self.cache)
            except Cancelled:
                end = ("cancelled", None, None)
            except RunError as e:  # an AnswerError still carries the tries (core.ask)
                end = ("failed", str(e), None, getattr(e, "answer", None))
            except Exception as e:
                log.exception("run %s: node %s failed", run_id, ctx.node)
                end = ("failed", f"{ctx.node}: internal error ({type(e).__name__})", None)
            else:
                end = (
                    "succeeded",
                    None,
                    resolved
                    | ({"params": ctx.resolved} if ctx.resolved else {})
                    | ({"texts": ctx.texts} if ctx.texts else {}),
                    ctx.answer,
                )
        except Exception as e:  # the cancels KV or a publish broke: still try to end the run
            log.exception("run %s: runner error", run_id)
            end = ("failed", f"runner error ({type(e).__name__})", None)
        finally:
            beat.cancel()
            if stop_watch:
                with contextlib.suppress(Exception):
                    await stop_watch()
            self.cache.trim()
            if self.after_run == "unload":  # Unload everything: cached node results hold memory too
                self.cache.clear()
            if self.residency is not None and not self.stalled:
                try:
                    await asyncio.get_running_loop().run_in_executor(GPU, self.residency.after_run, self.after_run)
                except Exception:
                    log.exception("after-run unload failed")
            self.ctx, self.idle_since = None, time.monotonic()
            if end and not self.stalled:  # a stalled runner stays offline until it restarts
                # still naming the run (its lease), resident as after_run left it
                await self.host.put()
                try:
                    await self._end(events, *end)
                except Exception as e:
                    log.exception("run %s: could not publish %s", run_id, end[0])
                    with contextlib.suppress(Exception):
                        await events.status("failed", f"runner error ({type(e).__name__})")
            self.host.run_id = None
            if not self.stalled:
                await self.host.put()

    async def _end(self, events, status: str, error=None, resolved=None, answer=None) -> None:
        """The terminal status, unless the stall watchdog already sent one."""
        log.info("run %s: %s%s", events.cmd["job_id"], status, f" ({error})" if error else "")
        if not self.stalled:
            await events.status(status, error, resolved, answer)

    def _stalled_for(self) -> float | None:
        """Seconds past the running stage's stall limit since the last cancel point, or None."""
        ctx = self.ctx
        if ctx is None or ctx.impl is None:
            return None
        quiet = time.monotonic() - ctx.alive
        return quiet if quiet > ctx.impl.stall_s else None

    async def _in_progress(self, msg, events) -> None:
        """Tell NATS the run is alive every HEARTBEAT seconds, within ACK_WAIT, while it passes cancel points;
        past the stall limit, fail the run, ack it, go offline and exit."""
        while True:
            await asyncio.sleep(HEARTBEAT)
            if (quiet := self._stalled_for()) is not None:
                self.stalled = True
                node = self.ctx.node
                log.error("run %s stalled in %s for %.0f s: exiting", msg.subject, node, quiet)
                with contextlib.suppress(Exception):
                    await events.status(
                        "failed",
                        f"{node}: stalled, no progress for {quiet:.0f} s; runner restarting",
                    )
                with contextlib.suppress(Exception):
                    await msg.ack_sync()
                await self.host.offline()
                self.exit(STALLED)
                return
            try:
                await msg.in_progress()
            except Exception:
                log.warning("in_progress failed", exc_info=True)
