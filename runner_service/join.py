"""Joins this machine to a stack as an app-added host (plan 83, Add a machine; contracts/README.md, App-added hosts).
Run by .tools/join-host (or the contract test, inside the runner image):

    python join.py hj_<rand>.<host>.<ca sha256> --machine nvidia|mac [--stack <addr>] [--nats <host:port>]
                   [--s3 <https url>] [--out <dir>] [--hostname <name>]

1. The token names the host and the stack CA's sha256. Address: the tunnel's 127.0.0.1:4222 and https://127.0.0.1:8333,
   or with --stack the link's <addr>:4443 (NATS through Kong's TLS) and https://<addr>:8334; --nats/--s3 override.
2. Probe: a TLS handshake without verification reads the server's chain; the cert whose sha256 is the token's is the
   CA (else: not your stack, and the token is never sent).
3. NATS over TLS (handshake first), verified against that CA, as join_<host> with the token as password: request
   hosts.join.<host>; the reply holds the host's NATS passwords per env, its S3 key and the CA.
4. Writes into --out (default the repo's deploy/secrets; 0700, files 0600) what `make runners HOST=<h>` and
   `make runners-nvidia GPU_HOST=<h>` read. Never prints a secret. Exit 0 joined; 1 with a one-line reason.
"""

import argparse
import asyncio
import hashlib
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
from pathlib import Path

import nats

TOKEN = re.compile(r"^hj_[A-Za-z0-9_-]{43}\.([a-z][a-z0-9]{1,15})\.([0-9a-f]{64})$")
SAFE = re.compile(r"^[A-Za-z0-9_-]+$")  # passwords and keys go into URLs and env files as they are
OUT = Path(__file__).resolve().parent.parent / "deploy" / "secrets"


class Refused(Exception):
    """A one-line reason, never a secret."""


def parse_token(token: str) -> tuple[str, str]:
    """(host, CA sha256 hex) of a join token."""
    m = TOKEN.match(token.strip())
    if not m:
        raise Refused("not a join token (hj_…): copy the whole command again")
    return m[1], m[2]


def bracket(host: str) -> str:
    """An IPv6 address in a URL or host:port."""
    try:
        return f"[{host}]" if ipaddress.ip_address(host).version == 6 else host
    except ValueError:
        return host


def addresses(stack: str | None, nats_addr: str | None, s3: str | None) -> tuple[str, int, str]:
    """(NATS host, NATS port, S3 endpoint): the tunnel's loopback ports, or the link address's."""
    host, port, endpoint = "127.0.0.1", 4222, "https://127.0.0.1:8333"
    if stack:
        host, port, endpoint = stack, 4443, f"https://{bracket(stack)}:8334"
    if nats_addr:
        h, _, p = nats_addr.rpartition(":")
        if not h or not p.isdigit():
            raise Refused("--nats: host:port")
        host, port = h.strip("[]"), int(p)
    if s3:
        if not s3.startswith("https://"):
            raise Refused("--s3: an https:// address")
        endpoint = s3.rstrip("/")
    return host, port, endpoint


def probe(host: str, port: int, fingerprint: str, timeout: float = 10) -> str:
    """The stack's CA as PEM: the cert in the server's TLS chain whose sha256 is `fingerprint`. TLS first (NATS
    waits for our ClientHello; Kong's stream port is TLS only); nothing is sent but the handshake."""
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.check_hostname, ctx.verify_mode = False, ssl.CERT_NONE
    try:
        with socket.create_connection((host, port), timeout=timeout) as raw, ctx.wrap_socket(raw) as tls:
            chain = tls.get_unverified_chain() or []
    except (OSError, ssl.SSLError) as e:
        raise Refused(f"cannot reach the stack at {bracket(host)}:{port}: {e.__class__.__name__}") from None
    for der in chain:
        if hashlib.sha256(der).hexdigest() == fingerprint:
            return ssl.DER_cert_to_PEM_cert(der)
    raise Refused(f"{bracket(host)}:{port} is not the stack this command is for (its certificate differs)")


def fingerprint_of(pem: str) -> str:
    return hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest()


async def redeem(host: str, port: int, name: str, token: str, ca_pem: str, body: dict, timeout: float = 10) -> dict:
    """The join reply (ok) for hosts.join.<name>; Refused on an error reply, a refused login or no answer."""
    ctx = ssl.create_default_context(cadata=ca_pem)
    try:
        nc = await nats.connect(
            f"tls://{bracket(host)}:{port}",
            user=f"join_{name}",
            password=token,
            tls=ctx,
            tls_handshake_first=True,
            inbox_prefix=f"_INBOX_join_{name}",
            allow_reconnect=False,
            max_reconnect_attempts=0,
            connect_timeout=timeout,
        )
    except Exception as e:  # noqa: BLE001 (nats-py raises several kinds; the reason is the class name only)
        what = (
            "used, expired or replaced: make a new one in Hosts"
            if "authorization" in str(e).lower()
            else type(e).__name__
        )
        raise Refused(f"the stack refused the join token ({what})") from None
    try:
        msg = await nc.request(f"hosts.join.{name}", json.dumps(body).encode(), timeout=timeout)
    except Exception as e:  # noqa: BLE001
        raise Refused(f"no answer from the stack ({type(e).__name__})") from None
    finally:
        await nc.close()
    try:
        reply = json.loads(msg.data)
    except ValueError:
        raise Refused("the stack's answer is not JSON") from None
    if reply.get("error") or reply.get("code"):
        raise Refused(f"{reply.get('code', 'refused')}: {reply.get('error', '')}".rstrip(": "))
    return reply


def secure_write(path: Path, text: str) -> None:
    """0600 from the first byte; an existing file is rewritten in place."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(text)
    os.chmod(path, 0o600)


def write(out: Path, name: str, machine: str, reply: dict, ca_pem: str, nats_host: str, nats_port: int,
          s3: str) -> list[str]:  # fmt: skip
    """Writes the host's files; returns its envs. Refused before any write when the reply is not usable."""
    if reply.get("host") not in (None, name):
        raise Refused("the stack answered for another host")
    envs, s3keys = reply.get("nats") or {}, reply.get("s3") or {}
    values = [*envs.values(), s3keys.get("key", ""), s3keys.get("secret", "")]
    if not envs or not all(isinstance(v, str) and SAFE.match(v) for v in values) or not all(map(SAFE.match, envs)):
        raise Refused("internal: the stack's answer is incomplete")
    if fingerprint_of(reply.get("tls_ca") or ca_pem) != fingerprint_of(ca_pem):
        raise Refused("the stack's CA differs from the one this command pins")
    if (out / "stack_tls_cert").exists() and (out / "tls_ca").exists() and (out / "tls_ca").read_text() != ca_pem:
        raise Refused(f"{out} holds a stack of its own: run the command in a new folder")
    out.mkdir(parents=True, exist_ok=True)
    os.chmod(out, 0o700)
    addr = f"{bracket(nats_host)}:{nats_port}"
    for env, pw in envs.items():
        user = f"runner_{name}_{env}"
        secure_write(out / f"nats_{user}_password", pw)
        secure_write(out / f"nats_{user}_url", f"tls://{user}:{pw}@{addr}")
    secure_write(out / f"s3_runner_{name}_access_key_id", s3keys["key"])
    secure_write(out / f"s3_runner_{name}_secret_access_key", s3keys["secret"])
    secure_write(out / "tls_ca", ca_pem)
    # host_<h>.env: the values the Makefile's runner targets source; lines join-host added (HELMSTUDIO_MODELS) stay
    env_file = out / f"host_{name}.env"
    mine = {"HOST_MACHINE": machine, "NATS_INBOX_PREFIX": reply.get("inbox_prefix") or "_INBOX_H", "S3_ENDPOINT": s3}
    kept = [
        ln for ln in (env_file.read_text().splitlines() if env_file.exists() else []) if ln.split("=")[0] not in mine
    ]
    secure_write(env_file, "".join(f"{k}={v}\n" for k, v in mine.items()) + "".join(f"{ln}\n" for ln in kept))
    return sorted(envs)


def main(argv: list[str] | None = None) -> int:
    a = argparse.ArgumentParser(description="Join this machine to a helmstudio stack (Hosts › Add a machine).")
    a.add_argument("token")
    a.add_argument("--machine", required=True, choices=["nvidia", "mac"])
    a.add_argument("--stack", help="the stack's link address (tailnet or LAN); default: the SSH tunnel")
    a.add_argument("--nats", help="NATS host:port (overrides)")
    a.add_argument("--s3", help="S3 https endpoint (overrides)")
    a.add_argument("--out", type=Path, default=OUT)
    a.add_argument("--hostname", default=socket.gethostname())
    args = a.parse_args(argv)
    try:
        name, fp = parse_token(args.token)
        host, port, s3 = addresses(args.stack, args.nats, args.s3)
        ca = probe(host, port, fp)
        body = {"machine": args.machine, "hostname": args.hostname[:63]}
        reply = asyncio.run(redeem(host, port, name, args.token.strip(), ca, body))
        envs = write(args.out, name, args.machine, reply, ca, host, port, s3)
    except Refused as e:
        print(f"join: {e}", file=sys.stderr)
        return 1
    print(f"joined as host {name} (envs {', '.join(envs)}); credentials in {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
