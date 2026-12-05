"""evt.run.<host>.<session_id>.{status,progress,output} for one run (<host> is this runner's: its NATS user may
publish only evt.run.<host>.>, and the projector applies only the events of the host the run was released to).
`seq` is per run, from 1, over all three kinds; it lives in memory because a run command is delivered once (studio, not redelivery, retries a run). Every message
is checked against the contract before it leaves and is published with Nats-Msg-Id <run_id>:<attempt>:<seq>
(seq restarts at 1 for each attempt; data.attempt is the command's attempt); the publish
waits for JetStream's ack, and is retried for up to RETRY_FOR seconds (JetStream drops a duplicate by its id), so a
broker hiccup does not fail the run. `retried` gives a run's other NATS calls (the cancel key's read and watch) the
same grace."""

import asyncio
import json
import uuid
from datetime import UTC, datetime

from config import HOST
from messaging import schemas

RETRY_FOR = 10.0  # seconds a publish is retried
RETRY_EVERY = 0.5  # seconds between tries


async def retried(call):
    """`await call()`, tried again every RETRY_EVERY seconds for up to RETRY_FOR seconds while it raises (NATS
    restarting or reconnecting); the last error is raised."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + RETRY_FOR
    while True:
        try:
            return await call()
        except Exception:
            if loop.time() + RETRY_EVERY > deadline:
                raise
            await asyncio.sleep(RETRY_EVERY)


def now() -> str:
    """The current UTC time as RFC 3339 with a Z suffix."""
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def envelope(cmd: dict, type_: str, data: dict) -> dict:
    """The `type_` event of the job `cmd` names, carrying `data`. ValueError when it is off-contract."""
    msg = {
        "type": type_,
        "version": 1,
        "id": str(uuid.uuid4()),
        "job_id": cmd["job_id"],
        "owner_id": cmd["owner_id"],
        "occurred_at": now(),
        "trace": {k: v for k, v in cmd["trace"].items() if k in ("traceparent", "tracestate", "correlation_id")},
        "data": data,
    }
    if errs := schemas.message_errors(msg):
        raise ValueError(f"{type_} is off-contract: {'; '.join(errs[:3])}")
    return msg


async def send(js, subject: str, msg: dict, msg_id: str) -> None:
    """Publish `msg` with Nats-Msg-Id `msg_id` and wait for the stream's ack, `retried`."""
    body, headers = json.dumps(msg).encode(), {"Nats-Msg-Id": msg_id}
    await retried(lambda: js.publish(subject, body, headers=headers))


class RunEvents:
    """Builds and publishes the events of the run named by a cmd.run.execute command."""

    def __init__(self, js, cmd: dict) -> None:
        self.js, self.cmd, self.seq = js, cmd, 0

    def build(self, kind: str, data: dict) -> dict:
        """The next evt.run.<kind> message, seq included. ValueError when it is off-contract (the
        seq is not used up)."""
        cmd, seq = self.cmd, self.seq + 1
        msg = envelope(cmd, f"evt.run.{kind}", {"seq": seq, "attempt": cmd["data"].get("attempt", 1)} | data)
        self.seq = seq
        return msg

    async def publish(self, kind: str, data: dict) -> dict:
        """Send evt.run.<kind> and wait for the stream's ack. Returns the message sent."""
        msg = self.build(kind, data)
        subject = f"evt.run.{HOST}.{self.cmd['data']['session_id']}.{kind}"
        await send(self.js, subject, msg, f"{msg['job_id']}:{msg['data']['attempt']}:{msg['data']['seq']}")
        return msg

    async def status(
        self,
        status: str,
        error: str | None = None,
        resolved: dict | None = None,
        answer: dict | None = None,
    ) -> dict:
        """running (with the host), succeeded (with the resolved values), failed (with a plain error) or
        cancelled; a text workflow's succeeded (or schema-failed) status carries its `answer`."""
        data: dict = {"status": status}
        if status == "running":
            data["host"] = HOST
        if error:
            data["error"] = error[:2000]
        if resolved:
            data["resolved"] = resolved
        if answer is not None:
            data["answer"] = answer
        return await self.publish("status", data)

    async def progress(
        self, node: str, step: int, of: int, phase: str | None = None, eta_s: float | None = None,
        phase_id: str | None = None, chunk: dict | None = None, chunks_done: list | None = None,
    ) -> dict:  # fmt: skip
        """One step of a stepping node done; phase says what it is doing (loading transformer, sampling), phase_id
        (API 1.36) which of the node's phases it is in; chunk and chunks_done (API 1.136) a chunked render's."""
        data = {"node": node, "step": step, "of": of}
        if phase:
            data["phase"] = phase[:80]
        if phase_id:
            data["phase_id"] = phase_id
        if chunk:
            data["chunk"] = chunk
        if chunks_done is not None:
            data["chunks_done"] = chunks_done
        if eta_s is not None:
            data["eta_s"] = eta_s
        return await self.publish("progress", data)

    async def output(self, **data) -> dict:
        """One output stored: index, key, kind, width, height, bytes, etag, seed."""
        return await self.publish("output", {k: v for k, v in data.items() if v is not None})
