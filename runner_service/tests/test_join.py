"""join.py (plan 83, Add a machine): token, addresses, the CA probe against a real TLS server, the redeem with a fake
NATS, the files it writes (0600, never printed)."""

import json
import socket
import ssl
import stat
import subprocess
import threading

import pytest

import join

TOK = "hj_" + "A" * 43
FP = "ab" * 32


@pytest.fixture(scope="module")
def certs(tmp_path_factory):
    """A CA and a server cert it signed; chain = server cert + CA (as make-secrets writes stack_tls_cert)."""
    d = tmp_path_factory.mktemp("tls")

    def ossl(*a):
        subprocess.run(["openssl", *a], cwd=d, check=True, capture_output=True)

    ossl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=test CA", "-keyout", "ca.key", "-out", "ca.crt",
         "-days", "1")  # fmt: skip
    ossl("req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=stack", "-keyout", "srv.key", "-out", "srv.csr")
    ossl("x509", "-req", "-in", "srv.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-set_serial", "7", "-days", "1",
         "-out", "srv.crt")  # fmt: skip
    (d / "chain.crt").write_text((d / "srv.crt").read_text() + (d / "ca.crt").read_text())
    ca = (d / "ca.crt").read_text()
    return d, ssl.DER_cert_to_PEM_cert(ssl.PEM_cert_to_DER_cert(ca))


@pytest.fixture
def tls_server(certs):
    """A TLS server on 127.0.0.1 presenting the chain; answers handshakes until the test ends."""
    d, _ = certs
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(d / "chain.crt", d / "srv.key")
    srv = socket.create_server(("127.0.0.1", 0))
    srv.settimeout(0.2)
    stop = threading.Event()

    def serve():
        while not stop.is_set():
            try:
                c, _ = srv.accept()
            except TimeoutError:
                continue
            try:
                with ctx.wrap_socket(c, server_side=True):
                    pass
            except OSError, ssl.SSLError:
                pass

    t = threading.Thread(target=serve, daemon=True)
    t.start()
    yield srv.getsockname()[1]
    stop.set()
    t.join()
    srv.close()


def test_parse_token():
    assert join.parse_token(f"{TOK}.lab.{FP}") == ("lab", FP)
    for bad in ["", f"{TOK}.Lab.{FP}", f"{TOK}.mac1.{FP[:-1]}", f"hj_short.lab.{FP}", f"{TOK}.l.{FP}"]:
        with pytest.raises(join.Refused):
            join.parse_token(bad)


def test_addresses():
    assert join.addresses(None, None, None) == ("127.0.0.1", 4222, "https://127.0.0.1:8333")
    assert join.addresses("studio.tail1.ts.net", None, None) == ("studio.tail1.ts.net", 4443,
                                                                 "https://studio.tail1.ts.net:8334")  # fmt: skip
    assert join.addresses("fd7a::5", None, None) == ("fd7a::5", 4443, "https://[fd7a::5]:8334")
    assert join.addresses(None, "nats:4222", "https://seaweedfs:8334/") == ("nats", 4222, "https://seaweedfs:8334")
    with pytest.raises(join.Refused):
        join.addresses(None, None, "http://seaweedfs:8333")


def test_probe_pins_the_ca(certs, tls_server):
    _, ca = certs
    fp = join.fingerprint_of(ca)
    assert join.probe("127.0.0.1", tls_server, fp) == ca
    with pytest.raises(join.Refused, match="not the stack"):
        join.probe("127.0.0.1", tls_server, FP)


def test_probe_unreachable():
    s = socket.create_server(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    with pytest.raises(join.Refused, match="cannot reach"):
        join.probe("127.0.0.1", port, FP, timeout=2)


class FakeNC:
    def __init__(self, reply):
        self.reply, self.sent = reply, None

    async def request(self, subject, data, timeout):
        self.sent = (subject, json.loads(data))
        return type("Msg", (), {"data": json.dumps(self.reply).encode()})

    async def close(self):
        pass


def fake_connect(monkeypatch, reply, calls):
    nc = FakeNC(reply)

    async def connect(url, **kw):
        calls.append((url, kw))
        return nc

    monkeypatch.setattr(join.nats, "connect", connect)
    return nc


OK = {"host": "lab", "nats": {"torch": "pwT0rch", "native": "pwN4tive"}, "s3": {"key": "runner-lab-k", "secret": "s3cret"},
      "inbox_prefix": "_INBOX_H"}  # fmt: skip


async def test_redeem(monkeypatch, certs):
    _, ca = certs
    calls = []
    nc = fake_connect(monkeypatch, OK | {"tls_ca": ca}, calls)
    reply = await join.redeem("10.0.0.5", 4443, "lab", "tok", ca, {"machine": "nvidia"})
    assert reply["nats"]["torch"] == "pwT0rch"
    url, kw = calls[0]
    assert url == "tls://10.0.0.5:4443" and kw["user"] == "join_lab" and kw["password"] == "tok"
    assert kw["tls_handshake_first"] and kw["inbox_prefix"] == "_INBOX_join_lab" and not kw["allow_reconnect"]
    assert nc.sent == ("hosts.join.lab", {"machine": "nvidia"})


async def test_redeem_refused(monkeypatch, certs):
    _, ca = certs
    fake_connect(monkeypatch, {"error": "this host takes a Mac", "code": "machine"}, [])
    with pytest.raises(join.Refused, match="machine: this host takes a Mac"):
        await join.redeem("h", 1, "lab", "tok", ca, {})

    async def refused(url, **kw):
        raise join.nats.errors.Error("nats: 'Authorization Violation'")

    monkeypatch.setattr(join.nats, "connect", refused)
    with pytest.raises(join.Refused, match="used, expired"):
        await join.redeem("h", 1, "lab", "tok", ca, {})


def test_write(tmp_path, certs):
    _, ca = certs
    out = tmp_path / "secrets"
    out.mkdir()
    (out / "host_lab.env").write_text("S3_ENDPOINT=old\nHELMSTUDIO_MODELS=/m\n")
    envs = join.write(out, "lab", "nvidia", OK | {"tls_ca": ca}, ca, "studio.local", 4443, "https://studio.local:8334")
    assert envs == ["native", "torch"]
    assert stat.S_IMODE(out.stat().st_mode) == 0o700
    for f in out.iterdir():
        assert stat.S_IMODE(f.stat().st_mode) == 0o600, f.name
    assert (out / "nats_runner_lab_torch_url").read_text() == "tls://runner_lab_torch:pwT0rch@studio.local:4443"
    assert (out / "nats_runner_lab_native_password").read_text() == "pwN4tive"
    assert (out / "s3_runner_lab_secret_access_key").read_text() == "s3cret"
    assert (out / "tls_ca").read_text() == ca
    assert (out / "host_lab.env").read_text() == (
        "HOST_MACHINE=nvidia\nNATS_INBOX_PREFIX=_INBOX_H\nS3_ENDPOINT=https://studio.local:8334\nHELMSTUDIO_MODELS=/m\n"
    )


def test_write_refuses(tmp_path, certs):
    d, ca = certs
    other = (d / "srv.crt").read_text()
    with pytest.raises(join.Refused, match="CA differs"):
        join.write(tmp_path, "lab", "mac", OK | {"tls_ca": other}, ca, "h", 1, "https://h")
    with pytest.raises(join.Refused, match="incomplete"):
        join.write(tmp_path, "lab", "mac", OK | {"nats": {"torch": "pw@x"}}, ca, "h", 1, "https://h")
    with pytest.raises(join.Refused, match="another host"):
        join.write(tmp_path, "lab", "mac", OK | {"host": "gcp"}, ca, "h", 1, "https://h")
    (tmp_path / "stack_tls_cert").write_text(other)
    (tmp_path / "tls_ca").write_text(other)
    with pytest.raises(join.Refused, match="stack of its own"):
        join.write(tmp_path, "lab", "mac", OK, ca, "h", 1, "https://h")
    assert not (tmp_path / "nats_runner_lab_torch_url").exists()


def test_main_never_prints_secrets(monkeypatch, tmp_path, certs, tls_server, capsys):
    _, ca = certs
    token = f"{TOK}.lab.{join.fingerprint_of(ca)}"
    fake_connect(monkeypatch, OK | {"tls_ca": ca}, [])
    rc = join.main([token, "--machine", "mac", "--nats", f"127.0.0.1:{tls_server}", "--s3", "https://127.0.0.1:8334",
                    "--out", str(tmp_path / "s")])  # fmt: skip
    out = capsys.readouterr()
    assert rc == 0 and "joined as host lab" in out.out
    for secret in [TOK, "pwT0rch", "pwN4tive", "s3cret"]:
        assert secret not in out.out + out.err
    assert (tmp_path / "s" / "host_lab.env").read_text().startswith("HOST_MACHINE=mac\n")
    fake_connect(monkeypatch, {"error": "token used", "code": "refused"}, [])
    assert (
        join.main([token, "--machine", "mac", "--nats", f"127.0.0.1:{tls_server}", "--out", str(tmp_path / "t")]) == 1
    )
    assert "refused: token used" in capsys.readouterr().err


def test_runner_stops_after_ten_minutes_of_auth_refusals():
    """A removed host's runner: refused at every reconnect for 10 minutes with no connect, it stops (exit 78) instead
    of retrying forever; many refusals in a short time do not stop it."""
    from nats.errors import AuthorizationError

    import main

    now = [0.0]
    a = main.AuthFailures(clock=lambda: now[0])
    assert not any(a.failed(AuthorizationError()) for _ in range(1000))  # a burst: not yet
    now[0] = 599
    assert not a.failed(Exception("nats: 'Authorization Violation'"))
    a.connected()  # a connect in between starts over
    now[0] = 700
    assert not a.failed(AuthorizationError())
    now[0] = 1299
    assert not a.failed(TimeoutError())  # other errors do not count
    assert not a.failed(AuthorizationError())
    now[0] = 1300
    assert a.failed(AuthorizationError())


def test_inbox_prefix():
    """NATS_INBOX_PREFIX (an app-added host: _INBOX_H) puts the user under it; unset, _INBOX_<user> as before."""
    code = "import config; print(config.INBOX_PREFIX)"
    run = lambda env: subprocess.run(["python", "-c", code], env=env, capture_output=True, text=True, check=True)
    base = {"PATH": __import__("os").environ["PATH"], "NATS_URL": "tls://runner_lab_torch:pw@h:4443"}
    assert run(base).stdout.strip() == "_INBOX_runner_lab_torch"
    assert run(base | {"NATS_INBOX_PREFIX": "_INBOX_H"}).stdout.strip() == "_INBOX_H.runner_lab_torch"
