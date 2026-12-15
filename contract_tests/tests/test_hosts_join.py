"""App-added hosts (API 1.173, plan 83; contracts/README.md "App-added hosts") on the test stack.

An admin adds a machine; the redeem script (runner_service/join.py, in the runner image) trades the command's one-time
token over NATS TLS (the compose address nats:4222, handshake first) for the host's NATS logins and S3 key; a fake
runner (env fake: studio's STUDIO_HOSTS_FAKE=on on this stack) then joins as that host through the auth callout and
runs echo. Remove revokes both at once. Also: a second redeem, an expired token and a non-admin are refused, a config
host cannot be removed here.

Serial: the hosts change (a second live host takes runs)."""

import os
import re
import subprocess
import tempfile
import uuid

import pytest
from helpers import (
    PROJECT,
    QUICK,
    STUDIO,
    docker_exec,
    new_session,
    ok,
    start_run,
    wait_for,
    wait_run,
)

pytestmark = pytest.mark.serial

ADMIN = f"{STUDIO}/admin"
IMAGE = os.environ.get("RUNNER_IMAGE", "helmstudio/runner:gate")
NET = f"{PROJECT}_default"
LONG = {"prompt.text": "a long fox", "echo.steps": 100, "echo.delay_ms": 300}  # ~30 s


def docker(*args: str, check: bool = True) -> subprocess.CompletedProcess:
    out = subprocess.run(["docker", *args], capture_output=True, timeout=120, check=False)
    if check and out.returncode:
        raise RuntimeError(out.stderr.decode()[-400:])
    return out


def image_exists() -> bool:
    return docker("image", "inspect", IMAGE, check=False).returncode == 0


def token_of(command: str) -> str:
    m = re.search(r"\bhj_[A-Za-z0-9_-]+\.[a-z0-9]+\.[0-9a-f]{64}\b", command)
    assert m, "no join token in the command"
    return m.group(0)


def redeem(token: str, out: str, machine: str = "nvidia") -> subprocess.CompletedProcess:
    """join.py in the runner image on the compose network; its files land in `out`."""
    return docker(
        "run", "--rm", "--network", NET, "-v", f"{out}:/s", "--entrypoint", "python", IMAGE,
        "join.py", token, "--machine", machine, "--nats", "nats:4222",
        "--s3", "https://seaweedfs:8334", "--out", "/s", "--hostname", "contract",
        check=False,
    )  # fmt: skip


def machine(client, name: str) -> dict | None:
    hl = ok(client.get(f"{STUDIO}/hosts"))
    return next((m for m in hl.get("machines") or [] if m["host"] == name), None)


def live(client, name: str) -> bool:
    hosts = ok(client.get(f"{STUDIO}/hosts"))["hosts"]
    return any(h["host"] == name and h["state"] != "offline" for h in hosts)


def s3_put(out: str, name: str) -> int:
    """0 when the host's key may put a run output, else 1 (denied)."""
    code = (
        "import boto3,sys\n"
        f"k=open('/s/s3_runner_{name}_access_key_id').read().strip()\n"
        f"s=open('/s/s3_runner_{name}_secret_access_key').read().strip()\n"
        "c=boto3.client('s3',endpoint_url='https://seaweedfs:8334',aws_access_key_id=k,"
        "aws_secret_access_key=s,region_name='us-east-1',verify='/s/tls_ca')\n"
        "try:\n c.put_object(Bucket='helmstudio',Key='u/contract/runs/join/probe.txt',Body=b'x')\n"
        "except Exception:\n sys.exit(1)\n"
    )
    return docker(
        "run", "--rm", "--network", NET, "-v", f"{out}:/s", "--entrypoint", "python", IMAGE, "-c", code,
        check=False,
    ).returncode  # fmt: skip


@pytest.fixture
def secrets_dir():
    with tempfile.TemporaryDirectory(prefix="hostjoin-") as d:
        os.chmod(d, 0o777)  # the runner image's user writes here
        yield d


def new_name() -> str:
    return "ct" + uuid.uuid4().hex[:8]


def remove(admin, name: str) -> None:
    r = admin.delete(f"{ADMIN}/hosts/{name}")
    assert r.status_code in (204, 404), r.text


def test_non_admin_refused(api):
    r = api.post(f"{ADMIN}/hosts", json={"name": new_name(), "machine": "nvidia", "link": "tunnel"})
    assert r.status_code in (403, 404), r.text
    assert (
        "machines" not in ok(api.get(f"{STUDIO}/hosts"))
        or not ok(api.get(f"{STUDIO}/hosts"))["machines"]
    )


def test_names_and_config_hosts(admin):
    for bad in ("mac", "fake", "fakeb", "gcp", "Bad", "x"):  # gcp, fakeb: config hosts
        r = admin.post(f"{ADMIN}/hosts", json={"name": bad, "machine": "nvidia", "link": "tunnel"})
        assert r.status_code in (409, 422, 400), (bad, r.text)
    r = admin.delete(f"{ADMIN}/hosts/fake")  # a config host (the stack's own)
    assert r.status_code == 409, r.text
    label = ok(admin.patch(f"{ADMIN}/hosts/fake", json={"label": "Fake box"}))
    assert label["label"] == "Fake box"
    ok(admin.patch(f"{ADMIN}/hosts/fake", json={"label": None}))


def test_expired_token_refused(admin, secrets_dir):
    if not image_exists():
        pytest.skip(f"no runner image {IMAGE}")
    name = new_name()
    cmd = ok(
        admin.post(
            f"{ADMIN}/hosts",
            json={
                "name": name,
                "machine": "nvidia",
                "link": "tunnel",
                "ssh": {"target": "me@203.0.113.9"},
            },
        ),
        201,
    )
    try:
        docker_exec(
            "postgres", "psql", "-U", "postgres", "-d", "studio", "-qc",
            f"UPDATE host_joins SET expires_at = now() - interval '1 minute' WHERE host = '{name}'",
        )  # fmt: skip
        assert machine(admin, name)["join"] == "expired"
        assert redeem(token_of(cmd["command"]), secrets_dir).returncode != 0
        assert not os.path.exists(f"{secrets_dir}/s3_runner_{name}_access_key_id")
        # a new command works again
        body = {"link": "tunnel", "ssh": {"target": "me@203.0.113.9"}}
        cmd2 = ok(admin.post(f"{ADMIN}/hosts/{name}/command", json=body), 201)
        assert token_of(cmd2["command"]) != token_of(cmd["command"])
        assert machine(admin, name)["join"] == "waiting"
        # not the token's machine kind: refused, nothing written
        assert redeem(token_of(cmd2["command"]), secrets_dir, machine="mac").returncode != 0
        assert not os.path.exists(f"{secrets_dir}/s3_runner_{name}_access_key_id")
        # ... and the command is not spent: the right machine joins with it
        wait_for(  # studio frees the claim after it kicked the refused session (about 1 s)
            lambda: redeem(token_of(cmd2["command"]), secrets_dir).returncode == 0,
            timeout=30, interval=1, what="the right machine joins with the same command",
        )  # fmt: skip
        assert os.path.exists(f"{secrets_dir}/s3_runner_{name}_access_key_id")
    finally:
        remove(admin, name)


def test_add_join_run_remove(admin, api, secrets_dir):
    if not image_exists():
        pytest.skip(f"no runner image {IMAGE}")
    name = new_name()
    cmd = ok(
        admin.post(
            f"{ADMIN}/hosts",
            json={"name": name, "label": "Contract box", "machine": "nvidia", "link": "tunnel",
                  "ssh": {"target": "me@203.0.113.9", "port": 2222}},
        ),
        201,
    )  # fmt: skip
    container = f"{PROJECT}-join-{name}"
    try:
        token = token_of(cmd["command"])
        assert cmd["command"].count(".tools/join-host") == 1
        assert "me@203.0.113.9 2222" in (cmd.get("stack_command") or "")
        assert machine(admin, name)["join"] == "waiting"

        first = redeem(token, secrets_dir)
        assert first.returncode == 0, first.stderr.decode()[-300:]
        assert token not in (first.stdout + first.stderr).decode()
        for f in (
            f"nats_runner_{name}_fake_url",
            f"s3_runner_{name}_access_key_id",
            "tls_ca",
            f"host_{name}.env",
        ):
            assert os.path.exists(f"{secrets_dir}/{f}"), f
            assert os.stat(f"{secrets_dir}/{f}").st_mode & 0o077 == 0, f  # 0600
        with tempfile.TemporaryDirectory(prefix="hostjoin-") as again:
            os.chmod(again, 0o777)
            assert redeem(token, again).returncode != 0  # single use
        assert machine(admin, name)["join"] == "joining"
        assert s3_put(secrets_dir, name) == 0

        docker(
            "run", "-d", "--name", container, "--network", NET, "-v", f"{secrets_dir}:/s:ro",
            "-e", f"RUNNER_HOST={name}", "-e", "RUNNER_ENV=fake",
            "-e", f"NATS_URL_FILE=/s/nats_runner_{name}_fake_url", "-e", "NATS_CA_FILE=/s/tls_ca",
            "-e", "NATS_INBOX_PREFIX=_INBOX_H", "-e", "S3_ENDPOINT=https://seaweedfs:8334",
            "-e", "S3_CA_FILE=/s/tls_ca", "-e", "S3_BUCKET=helmstudio",
            "-e", f"S3_ACCESS_KEY_ID_FILE=/s/s3_runner_{name}_access_key_id",
            "-e", f"S3_SECRET_ACCESS_KEY_FILE=/s/s3_runner_{name}_secret_access_key",
            "-e", "HELMSTUDIO_MODELS=/tmp/models", "-e", "RUNNER_RESERVE_GB=1", IMAGE,
        )  # fmt: skip
        wait_for(lambda: live(admin, name), timeout=120, interval=1, what=f"host {name} live")
        assert machine(admin, name) is None or machine(admin, name)["join"] is None
        h = next(h for h in ok(admin.get(f"{STUDIO}/hosts"))["hosts"] if h["host"] == name)
        assert (h["label"], h["added"]) == ("Contract box", "app"), h

        # echo on the app host: one long run holds a host, the quick one goes to the other
        sid = new_session(api, "Contract app host")["id"]
        hold = start_run(api, sid, LONG)
        try:
            busy = wait_for(
                lambda: (r := ok(api.get(f"{STUDIO}/runs/{hold['id']}")))["status"] == "running" and r,
                timeout=120, what="long run running",
            )["host"]  # fmt: skip
            quick = wait_run(api, start_run(api, sid, QUICK)["id"])
            assert quick["status"] == "succeeded", quick
            assert {busy, quick["host"]} == {"fake", name}, (busy, quick["host"])
        finally:
            api.post(f"{STUDIO}/runs/{hold['id']}/cancel")
        wait_run(api, hold["id"])

        assert admin.delete(f"{ADMIN}/hosts/{name}").status_code == 204
        assert s3_put(secrets_dir, name) == 1  # the key is gone at once
        # kicked, and its reconnects are refused (it stops after 10 min of refusals): offline
        wait_for(
            lambda: b"uthorization" in docker("logs", container).stderr + docker("logs", container).stdout,
            timeout=60, interval=2, what="the removed host's runner kicked and refused",
        )  # fmt: skip
        wait_for(lambda: not live(admin, name), timeout=90, interval=1, what=f"{name} offline")
        assert redeem(token, secrets_dir).returncode != 0
        assert admin.delete(f"{ADMIN}/hosts/{name}").status_code == 404
    finally:
        docker("rm", "-f", container, check=False)
        remove(admin, name)
