"""The code pack (plan 59, API 1.136, contracts/README.md "Code shots"; runtime `code`, uv project envs/code): a code
shot's render bundle drawn by Playwright's chromium-headless-shell, frame by frame, in parallel chunks.

render: the bundle key checked (under the run owner's u/<owner_id>/code/, a .zip), fetched, unpacked (plain paths only),
its manifest and every file's SHA-256 checked; the page served on a made-up origin by the runner itself, every other
request aborted, the browser locked (its own sandbox on, a dead proxy, DNS to nothing, WebRTC off twice); W workers
(one browser each) take the chunks the store does not hold yet (core.chunks), call render(t) per frame and pipe a JPEG
screenshot into one libx264 encoder per chunk; each chunk is stored as it ends; then the chunks are joined, the music
muxed, the stored chunks deleted and the clip handed to the output node from disk. Caps: a frame, READY, a chunk's
time, the browsers' memory (watched every second, READY included), each chunk's bit rate, free disk. Stop kills the
browsers and encoders.

Playwright is optional at import, so the registry builds in any env (tests)."""

import asyncio
import hashlib
import json
import math
import mimetypes
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
import zlib
from pathlib import Path

import config
from core import chunks, media
from core.graph import Cancelled, RunError
from messaging import schemas

try:  # the code env's; the registry builds without it (tests in the runner's own venv)
    from playwright.async_api import Error as PlaywrightError
except ImportError:
    PlaywrightError = OSError

ORIGIN = "https://bundle.helm/"
MANIFEST = schemas.BASE + "code/manifest.schema.json"
MAX_PIXELS = 3840 * 2160
BUNDLE_LIMIT = 200 << 20  # 200 MB packed (plan 59 point 4)
MAX_ENTRIES = 301  # 300 files and the manifest
WORKERS = {"2d": int(os.environ.get("RUNNER_CODE_WORKERS_2D", "8")),  # the owner's Mac (plan 59 phase 0)
           "3d": int(os.environ.get("RUNNER_CODE_WORKERS_3D", "6"))}  # fmt: skip
MEMORY = {"2d": (0.3, 0.14), "3d": (0.4, 0.15)}  # GB per worker: a + b × megapixels (phase 0, encoders included)
# the browser's graphics backend: Metal on a Mac (phase 0); vulkan on NVIDIA is plan 59 phase 7
ANGLE = os.environ.get("RUNNER_CODE_ANGLE") or ("metal" if sys.platform == "darwin" else "swiftshader")
READY_S, FRAME_S, FRAME_S_4K = 60, 5, 10
# in the chunks' fingerprint: a new encoder draws every chunk again
ENCODER = "x264-veryfast-crf16-max0.16bpp-t2sliced-gop2s-v3"
# the Mac egress locks (plan 59 phase 0): the route rules below, and independently of them these flags
FLAGS = ["--proxy-server=127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND",
         # the headless shell honours only the force- switch (phase 1: the plain one let a local STUN out there, the
         # other way round from Chrome for Testing in phase 0), so both
         "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
         "--ignore-gpu-blocklist",
         # a GPU's partial raster could keep an earlier frame's edges (the same t, other pixels: plan 65 phase 7)
         "--disable-partial-raster",
         "--js-flags=--max-old-space-size=4096", "--disable-background-networking", "--no-pings"]  # fmt: skip
NO_RTC = "delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; delete window.RTCDataChannel;"


def browsers() -> Path:
    return Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or config.CACHE / "playwright")


def setup(ctx=None) -> None:
    """The pinned headless shell (Playwright 1.64.1: Chromium build 1248) into the runner's cache, on first use; in a
    run, a cancel point every second (Stop and the stall watchdog see it)."""
    os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(browsers())
    if any(browsers().glob("chromium_headless_shell-*/INSTALLATION_COMPLETE")):
        return
    if ctx:
        ctx.progress(1, 1, "fetching the browser", "render")
    with tempfile.TemporaryFile("w+") as out:
        p = subprocess.Popen([sys.executable, "-m", "playwright", "install", "chromium-headless-shell"], stdout=out,
                             stderr=subprocess.STDOUT, text=True)  # fmt: skip
        start = time.monotonic()
        try:
            while p.poll() is None:
                if ctx:
                    ctx.check()
                if time.monotonic() - start > 1800:
                    raise RunError("render: fetching the browser failed: over 30 min")
                time.sleep(1)
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()
        if p.returncode:
            out.seek(0)
            raise RunError(f"render: fetching the browser failed: {out.read().strip()[-200:]}")


def workers(dim: str, mp: float, budget_gb: float | None) -> int:
    """The host's workers for 2D or 3D, lowered until the memory plan fits the run's budget (at least one)."""
    w = WORKERS[dim]
    while w > 1 and budget_gb is not None and peak_gb(dim, w, mp) > budget_gb:
        w -= 1
    return max(1, w)


def peak_gb(dim: str, w: int, mp: float) -> float:
    a, b = MEMORY[dim]
    return 0.5 + w * (a + b * mp)


def plan_s(frames: int, w: int, mp: float, style_ms: float) -> float:
    """The render's planned seconds (phase 0): frames ÷ min(workers × 1000 ÷ (25 + 5·mp + style_ms), 300 ÷ √mp) + 1."""
    return frames / min(w * 1000 / (25 + 5 * mp + style_ms), 300 / mp**0.5) + 1


def refuse_key(ctx, key: str) -> None:
    if not key:
        raise RunError(f"{ctx.node}: No bundle")
    if not key.startswith(f"u/{ctx.owner}/code/") or not key.endswith(".zip") or ".." in key or "//" in key:
        raise RunError(f"{ctx.node}: Bundle not yours")


def unpack(ctx, zip_path: Path, site: Path) -> dict:
    """The bundle's files under `site` and its manifest: plain relative paths only, no links, at most 300 files;
    every file's size and SHA-256 as the manifest lists them, no file it does not list."""
    try:
        z = zipfile.ZipFile(zip_path)
    except zipfile.BadZipFile:
        raise RunError(f"{ctx.node}: Bundle broken: not a zip") from None
    with z:
        entries = [i for i in z.infolist() if not i.is_dir()]
        if len(entries) > MAX_ENTRIES:
            raise RunError(f"{ctx.node}: Bundle broken: {len(entries)} files")
        for i in entries:
            parts = i.filename.split("/")
            link = (i.external_attr >> 16) & 0o170000 == 0o120000
            if i.filename.startswith("/") or "\\" in i.filename or any(p in ("", ".", "..") for p in parts) or link:
                raise RunError(f"{ctx.node}: Bundle broken: {i.filename[:80]}")
        try:
            if z.getinfo("manifest.json").file_size > 1 << 20:  # never inflated past 1 MB
                raise ValueError("over 1 MB")
            manifest = json.loads(z.read("manifest.json"))
        except KeyError, ValueError:
            raise RunError(f"{ctx.node}: Bundle broken: no manifest") from None
        if errs := schemas.errors(MANIFEST, manifest):
            raise RunError(f"{ctx.node}: Bundle broken: {errs[0][:160]}")
        if why := size_error(manifest["width"], manifest["height"]):
            raise RunError(f"{ctx.node}: Bundle broken: {why}")
        listed = {f["path"]: f for f in manifest["files"]}
        names = {i.filename for i in entries} - {"manifest.json"}
        sizes = {i.filename: i.file_size for i in entries}
        # the sizes the zip declares first (a zip bomb is never inflated): reading stops at them
        if names != set(listed) or any(sizes[p] != f["bytes"] for p, f in listed.items()) or sum(
                f["bytes"] for f in listed.values()) > BUNDLE_LIMIT:  # fmt: skip
            raise RunError(f"{ctx.node}: Bundle changed")
        total = 0
        for i in entries:
            if i.filename == "manifest.json":
                continue
            want = listed[i.filename]
            try:
                data = z.read(i)  # each at most 200 MB (the manifest's bound); the zip's own size is capped
            except (zipfile.BadZipFile, NotImplementedError, RuntimeError, EOFError, zlib.error) as e:
                raise RunError(f"{ctx.node}: Bundle broken: {type(e).__name__}") from None  # CRC, method, encrypted
            total += len(data)
            if len(data) != want["bytes"] or hashlib.sha256(data).hexdigest() != want["sha256"] or total > BUNDLE_LIMIT:
                raise RunError(f"{ctx.node}: Bundle changed")
            out = site / i.filename
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(data)
    if manifest["entry"] not in listed:
        raise RunError(f"{ctx.node}: Bundle broken: no {manifest['entry']}")
    for i in manifest["inputs"]:  # a video stays a store key under the owner's code folder; its frames are cut later
        if i["kind"] == "video" and (
            not i.get("key", "").startswith(f"u/{ctx.owner}/code/")
            or ".." in i["key"]
            or i["path"] in listed
            or any(p.startswith(i["path"] + "/") for p in listed)
        ):
            raise RunError(f"{ctx.node}: Bundle broken: video input {i['path'][:60]}")  # fmt: skip
    return manifest


def input_name(path: str) -> str:
    """An input's name from its bundle path: inputs/logo.png → logo, a video's inputs/clip → clip."""
    return Path(path).name.split(".")[0]


def cut_frames(ctx, manifest: dict, site: Path, tmp: Path, w: int, h: int, fps: int, seconds: float) -> Path | None:
    """Each video input's frames at the shot's fps under site/<path>/<n>.jpg (n from 0), at most the shot's width,
    for the shot's length. The free disk must hold them at the shot's size (half a byte a pixel, a generous JPEG)
    plus 1 GB. Returns the video input named `under` when it has sound, kept on disk: the shot's own sound (alpha.11
    row 20, Code shots: sound); the others are deleted (a pack's silent background stays silent).
    ponytail: every frame up front (the manifest's `needs` is not read); per chunk if a long 4K input fills disks."""
    bed = None
    for i in (x for x in manifest["inputs"] if x["kind"] == "video"):
        src = tmp / f"in-{input_name(i['path'])}"
        ctx.progress(1, 1, "fetching a video input", "render")
        if ctx._call(ctx.store.download(i["key"], src, BUNDLE_LIMIT)) is None:
            raise RunError(f"{ctx.node}: No video input at its key")
        out = site / i["path"]
        out.mkdir(parents=True, exist_ok=True)
        need = int(math.ceil(seconds * fps) * w * h * 0.5) + (1 << 30)
        free = shutil.disk_usage(site).free
        if free < need:
            raise RunError(f"{ctx.node}: Disk full: {need / 1e9:.1f} GB needed, {free / 1e9:.1f} GB free")
        ctx.progress(1, 1, "cutting a video input's frames", "render")
        r = subprocess.run([media.FFMPEG, "-nostdin", "-v", "error", "-i", str(src), "-t", f"{seconds:.3f}", "-vf",
                            f"fps={fps},scale='min({w},iw)':-2", "-q:v", "3", "-start_number", "0",
                            str(out / "%d.jpg")], check=False, capture_output=True, text=True, timeout=3600)  # fmt: skip
        if r.returncode:
            src.unlink(missing_ok=True)
            raise RunError(f"{ctx.node}: Video input: {(r.stderr.strip().splitlines() or ['ffmpeg failed'])[-1][:160]}")
        try:
            sound = input_name(i["path"]) == "under" and media.probe(src)["audio"] is not None
        except media.MediaError:
            sound = False
        if sound:
            bed = src
        else:
            src.unlink(missing_ok=True)
    return bed


def size_error(w: int, h: int) -> str | None:
    """Why w × h is not a code shot size (API 1.138: any even size, 320 to 3840 a side, at most 3840 × 2160 pixels;
    the params' rules are studio's, this is the runner's backstop), else None."""
    if not all(320 <= v <= 3840 and v % 2 == 0 for v in (w, h)):
        return f"{w} × {h}: even sides, 320 to 3840"
    return f"{w} × {h} is over 3840 × 2160 pixels" if w * h > MAX_PIXELS else None


def render(ctx, params: dict, inputs: dict) -> dict:
    key = params["bundle"]
    refuse_key(ctx, key)
    w, h, fps, frames = (int(params[k]) for k in ("width", "height", "fps", "frames"))
    if why := size_error(w, h):
        raise RunError(f"{ctx.node}: {why}")
    tmp = chunks.run_dir(ctx)
    site = tmp / "site"
    shutil.rmtree(site, ignore_errors=True)
    site.mkdir()
    ctx.progress(1, 1, "fetching the bundle", "render")
    got = ctx._call(ctx.store.download(key, tmp / "bundle.zip", BUNDLE_LIMIT))
    if got is None:
        raise RunError(f"{ctx.node}: No bundle at its key")
    if got[0] > BUNDLE_LIMIT:
        raise RunError(f"{ctx.node}: Bundle over 200 MB")
    manifest = unpack(ctx, tmp / "bundle.zip", site)
    dim, mp = manifest["dim"], w * h / 1e6
    if dim == "3d" and ANGLE == "swiftshader":
        raise RunError(f"{ctx.node}: 3D needs a GPU host")
    seconds = frames / fps
    helm = {"width": w, "height": h, "fps": fps, "duration_s": seconds, "dim": dim, "seed": manifest["seed"],
            "supersample": (1.5 if mp > 4 else 2) if dim == "3d" else 1,
            "options": manifest["options"] | (params.get("options") or {}), "texts": manifest["texts"],
            # as the workspace wrote it: name → path (a video's: its frames' folder)
            "inputs": {input_name(i["path"]): i["path"] for i in manifest["inputs"]}}  # fmt: skip
    (site / "helm.json").write_text(json.dumps(helm))
    bed = cut_frames(ctx, manifest, site, tmp, w, h, fps, seconds)
    n = workers(dim, mp, ctx.budget_gb)
    ranges = chunks.plan(frames, fps, n)
    fingerprint = hashlib.sha256(json.dumps([got[1], helm, [len(r) for r in ranges], ENCODER]).encode()).hexdigest()
    ch = chunks.Chunks(ctx, ranges, fps, fingerprint, tmp)
    pending = ch.resume()
    if pending:
        setup(ctx)
        style_ms = float(manifest.get("draw_ms", 0))
        asyncio.run(Draw(ctx, ch, site, w, h, fps, mp, style_ms, min(n, len(pending)), dim).run(pending))
    shot = ch.join(tmp / "shot.mp4")
    # plan 59 phase 6: the music and the effects at the page's cues (packed at its length; scaled if another is asked)
    music = params["music"][0]["audio"]["data"] if params["music"] else None
    scale = seconds / manifest["duration_s"] if manifest.get("duration_s") else 1.0
    effects = chunks.cue_effects(params.get("effects") or [], manifest.get("events") or [], scale)
    shot = chunks.mux(shot, music, seconds, tmp, effects, bed)
    if bed:
        bed.unlink(missing_ok=True)
    ch.drop()
    shutil.rmtree(site, ignore_errors=True)
    (tmp / "bundle.zip").unlink(missing_ok=True)
    return {"video": chunks.video_value(shot, ch)}


class Draw:
    """The browsers: one per worker, each drawing whole chunks off a shared list."""

    def __init__(self, ctx, ch, site: Path, w: int, h: int, fps: int, mp: float, style_ms: float, n: int, dim: str):
        self.ctx, self.ch, self.site, self.w, self.h, self.fps, self.n = ctx, ch, site, w, h, fps, n
        self.frame_s = FRAME_S_4K if mp > 4 else FRAME_S
        self.ms = 25 + 5 * mp + style_ms  # one worker's planned ms per frame
        self.limit_gb = peak_gb(dim, n, mp) * 1.5
        self.reported = 0.0
        self.queue: asyncio.Queue = asyncio.Queue()

    async def run(self, pending: list[int]) -> None:
        from playwright.async_api import async_playwright

        for k in pending:
            self.queue.put_nowait(k)
        try:
            async with async_playwright() as pw, asyncio.TaskGroup() as tg:
                tasks = [tg.create_task(self.worker(pw)) for _ in range(self.n)]
                tg.create_task(self.watch(tasks))
        except BaseExceptionGroup as group:  # the first worker's reason; the others were cancelled by it
            errs = [e for e in _leaves(group) if not isinstance(e, asyncio.CancelledError)]
            first = next((e for e in errs if isinstance(e, (RunError, Cancelled))), errs[0] if errs else group)
            if isinstance(first, (RunError, Cancelled)):
                raise first from None
            line = (str(first).strip().splitlines() or [type(first).__name__])[0]
            raise RunError(f"{self.ctx.node}: the browser failed: {line[:200]}") from None

    async def watch(self, tasks: list[asyncio.Task]) -> None:
        """The process tree's resident memory (browsers, encoders) against the plan + 50 %, every second until the
        workers end (READY waits and long frames included): past it, the run fails and the workers are cancelled
        (each closes its browser)."""
        import psutil

        me = psutil.Process()
        while not all(t.done() for t in tasks):
            total = 0
            for c in me.children(recursive=True):
                try:
                    total += c.memory_info().rss
                except psutil.Error:
                    continue
            if total / 2**30 > self.limit_gb:
                raise RunError(f"{self.ctx.node}: Too much memory: over {self.limit_gb:.1f} GB")
            await asyncio.sleep(1)

    async def serve(self, route) -> None:
        url = route.request.url
        if not url.startswith(ORIGIN):
            return await route.abort()
        rel = url[len(ORIGIN) :].split("?")[0].split("#")[0] or "index.html"
        f = (self.site / rel).resolve()
        if not f.is_relative_to(self.site.resolve()) or not f.is_file():
            return await route.fulfill(status=404, body="")
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        await route.fulfill(status=200, body=f.read_bytes(), content_type=ctype)

    @staticmethod
    async def refuse(ws) -> None:
        await ws.close()

    async def open(self, pw):
        args = [*FLAGS, f"--use-angle={ANGLE}"] + (["--enable-unsafe-swiftshader"] if ANGLE == "swiftshader" else [])
        browser = await pw.chromium.launch(args=args, chromium_sandbox=True)
        try:
            context = await browser.new_context(viewport={"width": self.w, "height": self.h}, device_scale_factor=1,
                                                service_workers="block", java_script_enabled=True)  # fmt: skip
            await context.add_init_script(NO_RTC)
            await context.route("**/*", self.serve)
            await context.route_web_socket("**/*", self.refuse)  # never connected: closed at once
            page = await context.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e).splitlines()[0][:200] if str(e) else "error"))
            await page.goto(ORIGIN + "index.html")
            deadline = time.monotonic() + READY_S
            while True:  # a second at a time: Stop is seen while the page sets up
                self.ctx.check()
                try:
                    await page.wait_for_function("window.READY === true", timeout=1000)
                    break
                except PlaywrightError:
                    if errors or time.monotonic() >= deadline:
                        raise RunError(f"{self.ctx.node}: Page error: {errors[0]}" if errors else
                                       f"{self.ctx.node}: Page not ready in {READY_S} s") from None  # fmt: skip
            if errors:
                raise RunError(f"{self.ctx.node}: Page error: {errors[0]}")
            if not await page.evaluate("typeof window.render === 'function' && typeof window.DUR === 'number'"):
                raise RunError(f"{self.ctx.node}: Page error: no render(t) or DUR")
        except BaseException:
            await browser.close()
            raise
        return browser, page, errors

    async def worker(self, pw) -> None:
        browser, page, errors = await self.open(pw)
        try:
            while not self.queue.empty():
                k = self.queue.get_nowait()
                r = self.ch.ranges[k - 1]
                cap = max(60 + 4 * len(r) * self.ms / 1000, 60 + 0.25 * len(r))
                try:
                    await asyncio.wait_for(self.chunk(page, errors, k, r), cap)
                except TimeoutError:
                    raise RunError(f"{self.ctx.node}: Chunk {k} failed: over {cap:.0f} s") from None
                await asyncio.to_thread(self.ch.store, k)
        finally:
            await browser.close()

    async def chunk(self, page, errors: list[str], k: int, r: range) -> None:
        out = self.ch.file(k)
        chunks.room(self.ctx, chunks.max_bytes(self.w, self.h, self.fps, len(r)) * self.n, out.parent)  # every worker's
        enc = await asyncio.create_subprocess_exec(*chunks.jpeg_encoder(self.fps, self.w, self.h, out),
                                                   stdin=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)  # fmt: skip
        try:
            for f in r:
                self.ctx.check()
                start = time.monotonic()
                try:
                    await asyncio.wait_for(page.evaluate("async t => { await window.render(t); }", f / self.fps),
                                           self.frame_s)  # fmt: skip
                except TimeoutError:
                    raise RunError(f"{self.ctx.node}: Too slow: {self.frame_s} s on one frame") from None
                except PlaywrightError as e:
                    first = errors[0] if errors else str(e).splitlines()[0][:200]
                    raise RunError(f"{self.ctx.node}: Page error: {first}") from None
                if errors:
                    raise RunError(f"{self.ctx.node}: Page error: {errors[0]}")
                left = max(0.5, self.frame_s - (time.monotonic() - start))
                img = await page.screenshot(type="jpeg", quality=90, timeout=left * 1000)
                enc.stdin.write(img)
                await enc.stdin.drain()
                self.ch.drawn += 1
                if time.monotonic() - self.reported >= 1:
                    self.reported = time.monotonic()
                    await asyncio.to_thread(self.ch.progress, k)
            enc.stdin.close()
            _, err = await enc.communicate()
            if enc.returncode:
                raise RunError(f"{self.ctx.node}: Chunk {k} failed: {media.last_line(err.decode(errors='replace'))}")
            self.ch.drawn -= len(r)  # now counted as done when stored
        finally:
            if enc.returncode is None:
                enc.kill()
                await enc.wait()


def _leaves(group: BaseExceptionGroup) -> list[BaseException]:
    out = []
    for e in group.exceptions:
        out += _leaves(e) if isinstance(e, BaseExceptionGroup) else [e]
    return out


if __name__ == "__main__":  # make code-render
    setup()
    print(f"code: the headless shell is in {browsers()}")
