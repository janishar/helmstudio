"""code_service: the code workspace (plan 59 phase 2, contracts/README.md "Code shots: the writer"). Answers
req.code.ws on code.ws.<op> (queue group code) for pipelines only; never calls a model or the internet. Its own
identities: NATS user code (subscribe code.ws.*, answer only) and the object store's `code` (u/*/code/* only).
Health: /tmp/healthy is touched every 5 s while NATS is connected."""

import asyncio
import json
import logging
from pathlib import Path

import nats

import agent_client
import config
from files import Refused
from ops import Workspace
from store import Store

log = logging.getLogger("code")
CONCURRENT = 16
HEALTHY = Path("/tmp/healthy")


async def answer(ws: Workspace, msg) -> None:
    try:
        req = json.loads(msg.data)
        if not isinstance(req, dict) or msg.subject != f"code.ws.{req.get('op')}":
            raise Refused("The subject names another op")
        reply = await ws.handle(req)
    except Refused as e:
        reply = {"error": str(e)[:500], "code": "refused"}
    except agent_client.AgentError as e:
        reply = {"error": str(e)[:500], "code": e.code}
    except ValueError as e:
        reply = {"error": f"Bad request: {str(e)[:200]}", "code": "refused"}
    except Exception:
        log.exception("code.ws: %s", msg.subject)
        reply = {"error": "Workspace error", "code": "internal"}
    if msg.reply:
        await msg.respond(json.dumps(reply).encode())


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
    ws = Workspace(Store())
    nc = await nats.connect(config.NATS_URL, name="code", max_reconnect_attempts=-1)
    gate = asyncio.Semaphore(CONCURRENT)
    tasks: set[asyncio.Task] = set()

    async def on(msg) -> None:
        async def one() -> None:
            async with gate:
                await answer(ws, msg)

        t = asyncio.create_task(one())
        tasks.add(t)
        t.add_done_callback(tasks.discard)

    await nc.subscribe("code.ws.*", queue="code", cb=on)
    log.info("code: answering code.ws.*")
    while True:
        if nc.is_connected:
            HEALTHY.touch()
        await asyncio.sleep(5)


if __name__ == "__main__":
    asyncio.run(main())
