"""code-s3 (plan 59): the object store's S3 port, and nothing else of it, on code-net. SeaweedFS also serves its
master, volume and filer APIs (no auth) wherever it listens, so it stays off code-net; this forwards each TCP
connection from :8333 to S3_UPSTREAM as it is (the request's signature included). It runs from the code image beside
code, holds no secret and reads nothing."""

import asyncio
import contextlib
import os

UPSTREAM = os.environ.get("S3_UPSTREAM", "seaweedfs:8333")


async def pipe(r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
    with contextlib.suppress(OSError):
        while data := await r.read(1 << 16):
            w.write(data)
            await w.drain()
        if w.can_write_eof():
            w.write_eof()


async def serve(r: asyncio.StreamReader, w: asyncio.StreamWriter) -> None:
    host, port = UPSTREAM.rsplit(":", 1)
    try:
        ur, uw = await asyncio.open_connection(host, int(port))
    except OSError:
        w.close()
        return
    try:
        await asyncio.gather(pipe(r, uw), pipe(ur, w))
    finally:
        uw.close()
        w.close()


async def main() -> None:
    server = await asyncio.start_server(serve, "0.0.0.0", 8333)
    print(f"code-s3: :8333 to {UPSTREAM}", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
