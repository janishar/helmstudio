"""code_service's side of the exec agent (exec/agent.py in code-exec): one JSON line each way per request, on the
Unix socket in the shared work volume's 0700 folder (only uid code and the agent reach it)."""

import asyncio
import json

import config


class AgentError(Exception):
    def __init__(self, error: str, code: str) -> None:
        super().__init__(error)
        self.code = code


async def call(op: str, timeout: float = 30, **args) -> dict:
    """The agent's answer to op; AgentError with its code when it refuses or fails."""
    try:
        reader, writer = await asyncio.wait_for(
            asyncio.open_unix_connection(str(config.AGENT_SOCKET), limit=4 << 20), 5
        )
    except (OSError, TimeoutError) as e:
        raise AgentError("The workspace's runner is not up", "internal") from e
    try:
        writer.write(json.dumps({"op": op, **args}).encode() + b"\n")
        await writer.drain()
        line = await asyncio.wait_for(reader.readline(), timeout)
    except TimeoutError as e:
        raise AgentError(f"{op}: no answer in {timeout:.0f} s", "caps") from e
    finally:
        writer.close()
    reply = json.loads(line or b'{"error": "The workspace\'s runner closed", "code": "internal"}')
    if "error" in reply:
        raise AgentError(reply["error"], reply.get("code", "internal"))
    return reply
