"""code-s3's forwarder: bytes both ways as they are, the upstream's end closes the client's side."""

import asyncio

import s3_proxy


async def test_bytes_go_through_both_ways(monkeypatch):
    async def echo(r, w):
        w.write(b"got " + await r.read(100))
        await w.drain()
        w.close()

    up = await asyncio.start_server(echo, "127.0.0.1", 0)
    monkeypatch.setattr(s3_proxy, "UPSTREAM", f"127.0.0.1:{up.sockets[0].getsockname()[1]}")
    proxy = await asyncio.start_server(s3_proxy.serve, "127.0.0.1", 0)
    r, w = await asyncio.open_connection("127.0.0.1", proxy.sockets[0].getsockname()[1])
    w.write(b"PUT /x")
    w.write_eof()
    assert await asyncio.wait_for(r.read(), 5) == b"got PUT /x"
    w.close()
    proxy.close()
    up.close()
