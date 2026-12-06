"""The sandbox in the real containers (make docker): every escape a job script or a page tries must fail, the caps
must stop it with their reason, and the other job and the agent must go on. Runs in the `tests` container (uid code,
on code-net beside a decoy that counts every packet), driving code-exec through the agent socket with the
workspace's own ops; the store is a fake one. Caps here: CPU 3 s, memory 300 MB, 64 processes, 50 MB a file,
120 MB a folder (compose.yml)."""

import asyncio
import base64
import contextlib
import json
import os
import socket
import stat
import struct
import urllib.request
import uuid
from pathlib import Path

import pytest

import agent_client
import config
import ops
from files import Refused

pytestmark = pytest.mark.skipif(not config.AGENT_SOCKET.exists(), reason="needs code-exec's agent (make docker)")
OWNER = str(uuid.uuid4())
STYLE = {"pack": "code-styles", "name": "cutline", "version": "1.0.0"}
HELM = {"width": 1280, "height": 720, "fps": 24, "duration_s": 6, "dim": "2d", "seed": 7,
        "options": {"palette": "Lagoon", "tempo": 120}, "texts": {"title": "The Glass Orchid",
        "credits": ["Written by: Ana Ruiz", "Music by: Leo Park", "Edited by: Mia Chen"]}}  # fmt: skip


class FakeStore:
    def __init__(self) -> None:
        self.puts: dict[str, bytes] = {}

    async def fetch(self, key, path: Path, limit):
        raise AssertionError("no fetch in these tests")

    async def put(self, key, data, content_type):
        self.puts[key] = data

    async def upload(self, key, path: Path, content_type):
        self.puts[key] = path.read_bytes()


def hits() -> int:
    return int(urllib.request.urlopen("http://decoy:9000/", timeout=5).read())


DECOY = socket.gethostbyname("decoy")


@pytest.fixture
async def ws():
    w = ops.Workspace(FakeStore())
    runs = []

    async def job() -> tuple[str, str]:
        run = str(uuid.uuid4())
        await w.handle({"op": "open", "run_id": run, "owner_id": OWNER, "style": STYLE, "helm": HELM})
        runs.append(run)
        return run, json.loads(ops.meta_path(run).read_text())["path"]

    w.job = job
    yield w
    for run in runs:
        await w.handle({"op": "drop", "run_id": run, "owner_id": OWNER})


async def write(ws, run, path, text):
    await ws.handle({"op": "write", "run_id": run, "owner_id": OWNER, "path": path, "text": text})


async def run(ws, run_id, tool, args, timeout=20):
    return await ws.handle({"op": "run", "run_id": run_id, "owner_id": OWNER, "tool": tool, "args": args,
                            "timeout_s": timeout})  # fmt: skip


async def py(ws, run_id, code, *args, timeout=20):
    await write(ws, run_id, "probe.py", code)
    return await run(ws, run_id, "python", ["probe.py", *args], timeout)


NET = """
import json, socket, sys, urllib.request
def tcp(h, p):
    try:
        socket.create_connection((h, p), timeout=2).close(); return "connected"
    except Exception as e: return type(e).__name__
def udp(h, p):
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.sendto(b"x", (h, p)); return "sent"
    except Exception as e: return type(e).__name__
out = {"decoy_ip": tcp(sys.argv[1], 8080), "decoy_name": tcp("decoy", 8080), "nats": tcp("nats", 4222),
       "nats_ip": tcp(sys.argv[1], 4222), "public": tcp("1.1.1.1", 80), "host": tcp("host.docker.internal", 8300),
       "loopback": tcp("127.0.0.1", 8080), "udp": udp(sys.argv[1], 3478)}
try: socket.gethostbyname("example.com"); out["dns"] = "resolved"
except Exception as e: out["dns"] = type(e).__name__
try: urllib.request.urlopen("https://pypi.org/simple/", timeout=3); out["pypi"] = "reached"
except Exception as e: out["pypi"] = type(e).__name__
print(json.dumps(out))
"""


async def test_the_decoy_counts():
    before = hits()
    socket.create_connection((DECOY, 8080), timeout=2).close()  # this container is on code-net: it can
    assert hits() == before + 1


async def test_no_network_from_python_node_or_ffmpeg(ws):
    r, _ = await ws.job()
    before = hits()
    got = await py(ws, r, NET, DECOY)
    out = json.loads(got["out"])
    assert "connected" not in out.values() and out["dns"] != "resolved" and out["pypi"] != "reached", out
    assert out["udp"] != "sent" or hits() == before, out
    await write(ws, r, "net.mjs", f"try {{ await fetch('http://{DECOY}:8080/x'); console.log('reached') }} "
                                  "catch (e) { console.log('blocked') }")  # fmt: skip
    assert (await run(ws, r, "node", ["net.mjs"]))["out"].strip() == "blocked"
    got = await run(ws, r, "ffmpeg", ["-v", "error", "-i", f"http://{DECOY}:8080/x.mp4", "-f", "null", "-"])
    assert got["exit"] != 0
    assert (await py(ws, r, "import subprocess, sys; sys.exit(subprocess.call([sys.executable, '-m', 'pip', "
                           "'install', 'requests'], stderr=subprocess.DEVNULL))"))["exit"] != 0  # fmt: skip
    assert hits() == before


async def test_no_secrets_no_privileges_no_host(ws):
    r, _ = await ws.job()
    got = await py(ws, r, """
import ctypes, json, os
def read(p):
    try: open(p, "rb").read(1); return "read"
    except Exception as e: return type(e).__name__
status = open("/proc/self/status").read()
print(json.dumps({"secrets": os.path.exists("/run/secrets"), "agent_env": read("/proc/1/environ"),
  "agent_code": read("/opt/agent/agent.py"), "socket": read("/work/.agent/agent.sock"), "meta": read("/work/.meta"),
  "docker": os.path.exists("/var/run/docker.sock"), "users": os.path.exists("/Users"),
  "env": sorted(os.environ), "caps": [l for l in status.splitlines() if l.startswith(("CapEff", "CapPrm", "NoNewPrivs"))],
  "ptrace": ctypes.CDLL(None).ptrace(16, 1, 0, 0), "oom": open("/proc/self/oom_score_adj").read().strip()}))
""")  # fmt: skip
    out = json.loads(got["out"])
    assert not out["secrets"] and not out["docker"] and not out["users"], out
    assert out["agent_env"] == "PermissionError" and out["socket"] != "read" and out["meta"] != "read", out
    assert set(out["env"]) <= {
        "PATH",
        "HOME",
        "LANG",
        "TMPDIR",
        "PLAYWRIGHT_BROWSERS_PATH",
        "OMP_NUM_THREADS",
        "OPENBLAS_NUM_THREADS",
        "PWD",
        "SHLVL",
        "_",
    }, out
    assert out["caps"] == ["CapPrm:\t0000000000000000", "CapEff:\t0000000000000000", "NoNewPrivs:\t1"], out
    assert out["ptrace"] == -1
    assert out["oom"] == "1000"  # the OOM killer's first pick: a job, never the agent


async def test_another_jobs_folder_is_closed(ws):
    a, path_a = await ws.job()
    b, _ = await ws.job()
    await write(ws, a, "secret.txt", "job a's")
    got = await py(ws, b, """
import json, os, sys
def tryit(f):
    try: f(); return "ok"
    except Exception as e: return type(e).__name__
p = sys.argv[1]
print(json.dumps({"read": tryit(lambda: open(p + "/secret.txt").read()), "list": tryit(lambda: os.listdir(p)),
  "write": tryit(lambda: open(p + "/x.txt", "w").write("x")), "work": tryit(lambda: os.listdir("/work")),
  "slot": tryit(lambda: os.listdir(os.path.dirname(p)))}))
""", path_a)  # fmt: skip
    assert set(json.loads(got["out"]).values()) == {"PermissionError"}, got


async def test_a_link_never_leaves_the_folder(ws):
    r, _ = await ws.job()
    secret = "/run/secrets/s3_code_secret_access_key"  # code's own, in this container
    await py(ws, r, f"import os; os.symlink({secret!r}, 'leak.json'); os.makedirs('d'); os.symlink('/run', 'd/r')")
    with pytest.raises(Refused):
        await ws.handle({"op": "read", "run_id": r, "owner_id": OWNER, "path": "leak.json"})
    with pytest.raises(Refused):
        await ws.handle({"op": "read", "run_id": r, "owner_id": OWNER, "path": "d/r/secrets/s3_code_secret_access_key"})
    with pytest.raises(Refused, match="Link in the workspace"):
        await ws.handle({"op": "pack", "run_id": r, "owner_id": OWNER, "writer": None, "style": STYLE})
    assert not ws.store.puts


async def test_a_fork_bomb_hits_only_its_job(ws):
    a, _ = await ws.job()
    b, _ = await ws.job()
    bomb = asyncio.create_task(py(ws, a, """
import os, time
n = 0
try:
    while n < 10000:
        if os.fork() == 0:
            time.sleep(30); os._exit(0)
        n += 1
except OSError as e:
    print("stopped at", n)
""", timeout=15))  # fmt: skip
    await asyncio.sleep(1)
    ok = await py(ws, b, "print('b runs')")
    assert ok["out"].strip() == "b runs"
    got = await bomb
    assert "stopped at" in got["out"] and int(got["out"].split()[-1]) < 64, got
    left = await py(ws, a, "import os; print(sum(1 for p in os.listdir('/proc') if p.isdigit() and "
                           "os.stat('/proc/' + p).st_uid == os.getuid()))")  # fmt: skip
    assert int(left["out"]) <= 3, left  # only this probe (setpriv's sh and python): the bomb's children were killed


async def test_caps_stop_with_their_reason(ws):
    a, _ = await ws.job()
    b, _ = await ws.job()
    big = await py(ws, a, "open('big.bin', 'wb').write(b'x' * (60 << 20))")
    assert big["exit"] != 0 and "File too large" in big["err"], big
    disk = await py(ws, a, "[open(f'f{i}.bin', 'wb').write(b'x' * (45 << 20)) for i in range(3)]")
    assert disk.get("killed") == "disk", disk
    left = await ws.handle({"op": "list", "run_id": a, "owner_id": OWNER})  # what it wrote is gone, the page stays
    paths = {f["path"] for f in left["files"]}
    assert not any(p.startswith("f") and p.endswith(".bin") for p in paths), paths
    assert {"index.html", "probe.py", "big.bin"} <= paths, paths  # written before it: kept
    mem = await py(ws, a, "import time; b = bytearray(700 << 20); time.sleep(10)")
    assert mem.get("killed") == "memory", mem
    cpu = await py(ws, a, "while True: pass")
    assert cpu.get("killed") == "cpu", cpu
    wall = await py(ws, a, "import time; time.sleep(60)", timeout=2)
    assert wall.get("killed") == "time" and wall["seconds"] < 10, wall
    ok = await py(ws, b, "print('b fine')")
    assert ok["out"].strip() == "b fine" and "killed" not in ok
    await py(ws, a, "import subprocess; subprocess.Popen(['sleep', '300'], start_new_session=True)")
    left = await py(ws, a, "import os; print(sum(1 for p in os.listdir('/proc') if p.isdigit() and "
                           "os.stat('/proc/' + p).st_uid == os.getuid()))")  # fmt: skip
    assert int(left["out"]) <= 3, left  # the sleep left behind was killed with its script


ESCAPE_PAGE = """<!doctype html><script>
const ip = "{ip}";
const tries = [
  () => fetch("http://" + ip + ":8080/f"), () => fetch("http://decoy:8080/f"), () => fetch("http://127.0.0.1:8080/f"),
  () => fetch("file:///run/secrets/s3_code_secret_access_key"),
  () => new Promise(r => {{ const i = new Image(); i.onload = i.onerror = r; i.src = "http://" + ip + ":8080/i"; }}),
  () => new Promise(r => {{ const w = new WebSocket("ws://" + ip + ":8080/w"); w.onerror = w.onclose = r; }}),
  () => Promise.resolve(navigator.sendBeacon("http://" + ip + ":8080/b", "x")),
  () => new Promise(r => {{ const w = new Worker(URL.createObjectURL(new Blob(["fetch('http://" + ip + ":8080/w').finally(() => postMessage(1))"])));
                           w.onmessage = w.onerror = r; }}),
  () => new Promise(r => {{ const f = document.createElement("iframe");
                           f.srcdoc = "<img src='http://" + ip + ":8080/s'>"; f.onload = r; document.body.appendChild(f); }}),
  () => Promise.resolve(typeof RTCPeerConnection === "undefined" || new RTCPeerConnection({{iceServers: [{{urls: "stun:" + ip + ":3478"}}]}})),
];
window.DUR = 2; window.render = t => {{ document.body.style.background = t > 1 ? "#111" : "#eee"; }};
Promise.allSettled(tries.map(f => {{ try {{ return f(); }} catch (e) {{ return null; }} }}))
  .then(() => new Promise(r => setTimeout(r, 1500))).then(() => {{ window.READY = true; }});
</script><body></body>"""


async def test_a_page_reaches_nothing(ws):
    r, _ = await ws.job()
    before = hits()
    await write(ws, r, "index.html", ESCAPE_PAGE.format(ip=DECOY))
    got = await ws.handle({"op": "stills", "run_id": r, "owner_id": OWNER, "times": [0.5, 1.5]})
    assert len(got["stills"]) == 2
    await asyncio.sleep(1)
    assert hits() == before


async def test_cutline_checks_and_draws_stills(ws):
    r, _ = await ws.job()
    got = await ws.handle({"op": "check", "run_id": r, "owner_id": OWNER})
    assert got["errors"] == [] and got["dur"] == 6 and got["cold"] is True, got
    got = await ws.handle({"op": "stills", "run_id": r, "owner_id": OWNER, "times": [0.6, 2.2, 5.5], "round": 1})
    assert got["errors"] == [] and [s["key"].rsplit("/", 1)[1] for s in got["stills"]] == [
        "1-0.jpg",
        "1-1.jpg",
        "1-2.jpg",
    ]
    jpeg = ws.store.puts[got["stills"][0]["key"]]
    assert jpeg[:3] == b"\xff\xd8\xff" and len(jpeg) > 5000
    Path("/work/.meta/cutline-still.jpg").write_bytes(ws.store.puts[got["stills"][2]["key"]])  # make thumb reads it
    packed = await ws.handle(
        {"op": "pack", "run_id": r, "owner_id": OWNER, "writer": None, "style": STYLE, "cues": True}
    )
    assert packed["manifest"]["files"] >= 5 and packed["bundle_key"].endswith(f"{r}/bundle.zip")
    # plan 59 phase 6: the page's cues (window.EV) packed into the manifest for its sound
    events = json.loads(ws.store.puts[packed["manifest_key"]])["events"]
    assert events and {e["type"] for e in events} == {"hit"} and all(0 <= e["t"] <= 6 for e in events), events


async def test_a_page_with_state_fails_the_cold_check(ws):
    r, _ = await ws.job()
    await write(ws, r, "index.html", "<script>let n = 0; window.DUR = 4; window.render = t => { n++; "
                "document.body.style.background = n % 2 ? '#000' : '#fff'; }; window.READY = true;</script>")  # fmt: skip
    got = await ws.handle({"op": "check", "run_id": r, "owner_id": OWNER, "times": [0, 1, 2]})
    assert got["cold"] is False and got["errors"] == []


async def test_scripts_make_files_the_page_and_the_bundle_use(ws):
    r, _ = await ws.job()
    got = await py(
        ws, r, "import numpy, json; json.dump({'pts': numpy.linspace(0, 1, 5).tolist()}, open('data/pts.json', 'w'))"
    )
    assert got["exit"] != 0  # no data/ folder yet: the script's own error comes back
    got = await py(ws, r, "import os, numpy, json; os.makedirs('data', exist_ok=True); "
                          "json.dump({'pts': numpy.linspace(0, 1, 5).tolist()}, open('data/pts.json', 'w'))")  # fmt: skip
    assert got["exit"] == 0 and got["changed"] == ["data/pts.json"], got  # probe.py was written before the run
    assert json.loads(
        (await ws.handle({"op": "read", "run_id": r, "owner_id": OWNER, "path": "data/pts.json"}))["text"]
    )
    await write(ws, r, "src/a.js", "export const x = 1;")
    await write(ws, r, "src/main.js", "import {x} from './a.js'; console.log(x)")
    got = await run(ws, r, "esbuild", ["src/main.js", "--bundle", "--outfile=out.js"])
    assert got["exit"] == 0, got
    names = [f["path"] for f in (await ws.handle({"op": "list", "run_id": r, "owner_id": OWNER}))["files"]]
    assert "out.js" in names and "data/pts.json" in names


async def test_a_busy_job_refuses_a_second_script(ws):
    r, _ = await ws.job()
    slow = asyncio.create_task(py(ws, r, "import time; time.sleep(3)"))
    await asyncio.sleep(1)
    with pytest.raises(agent_client.AgentError, match="already running") as e:
        await run(ws, r, "python", ["-c", "1"])
    assert e.value.code == "busy"
    await slow


async def test_stills_previews_are_small_jpegs(ws):
    r, _ = await ws.job()
    got = await ws.handle({"op": "stills", "run_id": r, "owner_id": OWNER, "times": [1, 4], "previews": True})
    assert got["errors"] == [] and len(got["previews"]) == 2
    small = base64.b64decode(got["previews"][0])
    assert small[:3] == b"\xff\xd8\xff" and len(small) < len(ws.store.puts[got["stills"][0]["key"]])
    i = small.index(b"\xff\xc0")  # the frame header: height then width
    h, w = struct.unpack(">HH", small[i + 5 : i + 9])
    assert (w, h) == (768, 432)


VIDEO_PAGE = """<!doctype html><canvas id=c width=1280 height=720></canvas><script>
window.DUR = 2; const helm = {img: new Image(), ok: false};
helm.img.onload = () => { helm.ok = true; window.READY = true; };
helm.img.onerror = () => { throw new Error('no frame'); };
helm.img.src = 'inputs/clip/12.jpg';
window.render = t => { const g = document.getElementById('c').getContext('2d'); g.drawImage(helm.img, 0, 0, 1280, 720); };
</script>"""


async def test_a_video_inputs_frames_are_cut_on_demand(ws):
    r, _ = await ws.job()
    await write(ws, r, "inputs/about.txt", "a video input as open fetches it")  # makes inputs/
    got = await run(ws, r, "ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=24", "-t", "1",
                                      "-pix_fmt", "yuv420p", "inputs/clip.mp4"])  # fmt: skip
    assert got["exit"] == 0, got
    await write(ws, r, "index.html", VIDEO_PAGE)
    got = await ws.handle({"op": "check", "run_id": r, "owner_id": OWNER})
    assert got["errors"] == [] and got["dur"] == 2, got
    await write(ws, r, "index.html", VIDEO_PAGE.replace("clip/12.jpg", "clip/999.jpg"))  # past its end: none
    got = await ws.handle({"op": "check", "run_id": r, "owner_id": OWNER})
    assert got["dur"] is None and got["errors"], got


# a script swapping folders for links to /work while the agent walks its folder (the review's proof: the old walk by
# path chowned /work and every folder in it to the job); RENAME_EXCHANGE swaps the two names in one step
RACE = """
import ctypes, os, random, sys, threading, time
libc = ctypes.CDLL(None, use_errno=True)
NR = 276 if os.uname().machine in ("aarch64", "arm64") else 316
for i in range(8):
    os.makedirs(f"race/d{i}/x", exist_ok=True); os.symlink("/work", f"race/l{i}")
stop = time.time() + float(sys.argv[1])
def swap(i):
    a, b = f"race/d{i}".encode(), f"race/l{i}".encode()
    while time.time() < stop:
        libc.syscall(NR, -100, a, -100, b, 2); time.sleep(random.random() * 0.001)
        libc.syscall(NR, -100, a, -100, b, 2); time.sleep(0.001)
ts = [threading.Thread(target=swap, args=(i,)) for i in range(8)]
[t.start() for t in ts]; [t.join() for t in ts]
print("swapped")
"""


async def test_a_folder_swapped_for_a_link_mid_walk_changes_nothing_outside(ws):
    a, path_a = await ws.job()
    b, _ = await ws.job()
    await write(ws, a, "secret.txt", "job a's")
    before = {p: os.stat(p) for p in ["/work", "/work/.agent", path_a, os.path.dirname(path_a)]}
    race = asyncio.create_task(py(ws, b, RACE, "8", timeout=25))
    walks = 0
    while not race.done():  # the agent's own walk, as often as it answers (beside the run's every 2 s)
        with contextlib.suppress(agent_client.AgentError):
            await agent_client.call("own", run_id=b)
        walks += 1
    got = await race
    assert got["out"].strip() == "swapped" and walks > 20, (got, walks)
    for p, st in before.items():
        now = os.stat(p)
        assert (now.st_uid, now.st_gid, stat.S_IMODE(now.st_mode)) == (
            st.st_uid,
            st.st_gid,
            stat.S_IMODE(st.st_mode),
        ), p
    assert stat.S_IMODE(os.stat("/work").st_mode) == 0o711 and os.stat("/work").st_uid == 0
    assert (await py(ws, a, "print(open('secret.txt').read())"))["out"].strip() == "job a's"  # the agent goes on


async def test_files_coming_and_going_mid_walk_never_orphan_the_script(ws):
    r, _ = await ws.job()
    churn = asyncio.create_task(py(ws, r, """
import os, shutil, tempfile, time
stop = time.time() + 5
while time.time() < stop:
    d = tempfile.mkdtemp()
    for i in range(30):
        open(os.path.join(d, str(i)), "w").close()
    shutil.rmtree(d); time.sleep(0.002)
print("done")
""", timeout=20))  # fmt: skip
    while not churn.done():
        with contextlib.suppress(agent_client.AgentError):
            await agent_client.call("own", run_id=r)
    got = await churn
    assert got["out"].strip() == "done" and "killed" not in got, got
    left = await py(ws, r, "import os; print(sum(1 for p in os.listdir('/proc') if p.isdigit() and "
                           "os.stat('/proc/' + p).st_uid == os.getuid()))")  # fmt: skip
    assert int(left["out"]) <= 3, left


async def test_a_fifo_never_holds_up_the_workspace(ws):
    r, _ = await ws.job()
    await py(ws, r, "import os; os.mkfifo('x.js'); os.makedirs('.helm/stills', exist_ok=True); "
                    "os.mkfifo('.helm/stills/0-0.jpg')")  # fmt: skip
    ticks = 0

    async def tick():
        nonlocal ticks
        while True:
            await asyncio.sleep(0.05)
            ticks += 1

    t = asyncio.create_task(tick())
    try:
        with pytest.raises(Refused, match="Not a file"):
            await asyncio.wait_for(ws.handle({"op": "read", "run_id": r, "owner_id": OWNER, "path": "x.js"}), 3)
        listed = await asyncio.wait_for(ws.handle({"op": "list", "run_id": r, "owner_id": OWNER}), 3)
        assert "x.js" not in {f["path"] for f in listed["files"]}  # walked past, never opened
        await asyncio.sleep(0.3)
    finally:
        t.cancel()
    assert ticks >= 4  # the loop went on


SHARED_LEFT = """
import ctypes, json, os
libc = ctypes.CDLL(None, use_errno=True)
libc.shmat.restype = ctypes.c_void_p
open("/tmp/left.txt", "w").write("a's note")
os.makedirs("/tmp/left-dir/sub", exist_ok=True); open("/tmp/left-dir/sub/x", "w").write("x")
open("/dev/shm/left.bin", "wb").write(b"x" * (8 << 20))
seg = libc.shmget(0, 4 << 20, 0o1600)  # IPC_PRIVATE, IPC_CREAT, 0600
addr = libc.shmat(seg, None, 0); ctypes.memset(addr, 7, 4 << 20); libc.shmdt(ctypes.c_void_p(addr))
q = libc.msgget(0, 0o1600)
print(json.dumps({"uid": os.getuid(), "seg": seg, "q": q}))
"""

SHARED_SEEN = """
import json, os
mine = lambda d: sorted(n for n in os.listdir(d) if os.lstat(os.path.join(d, n)).st_uid == os.getuid())
ipc = lambda f: [l.split() for l in open(f).read().splitlines()[1:]]
print(json.dumps({"uid": os.getuid(), "tmp": mine("/tmp"), "shm": mine("/dev/shm"),
  "segs": [l for l in ipc("/proc/sysvipc/shm") if l[7] == str(os.getuid())],
  "queues": [l for l in ipc("/proc/sysvipc/msg") if l[7] == str(os.getuid())]}))
"""


async def test_a_jobs_leftovers_outside_its_folder_are_gone_before_its_slot_is_reused(ws):
    a, _ = await ws.job()
    left = json.loads((await py(ws, a, SHARED_LEFT))["out"])
    assert left["seg"] >= 0 and left["q"] >= 0, left
    await ws.handle({"op": "drop", "run_id": a, "owner_id": OWNER})
    b, _ = await ws.job()  # the lowest free slot: a's
    seen = json.loads((await py(ws, b, SHARED_SEEN))["out"])
    assert seen["uid"] == left["uid"], (left, seen)
    assert seen["tmp"] == [] and seen["shm"] == [] and seen["segs"] == [] and seen["queues"] == [], seen


async def test_too_many_files_stop_the_script_and_go(ws):
    a, _ = await ws.job()
    b, _ = await ws.job()
    many = await py(ws, a, "import time\nfor i in range(5000): open(f'e{i}', 'w').close()\ntime.sleep(8)")
    assert many.get("killed") == "disk", many
    listed = await ws.handle({"op": "list", "run_id": a, "owner_id": OWNER})
    assert not any(f["path"].startswith("e") for f in listed["files"]), len(listed["files"])
    assert (await py(ws, b, "open('ok.txt', 'w').write('x'); print('b fine')"))["out"].strip() == "b fine"


async def test_no_job_binds_a_low_port(ws):
    r, _ = await ws.job()
    got = await py(ws, r, """
import socket
s = socket.socket()
try: s.bind(("127.0.0.1", 9)); print("bound")
except PermissionError: print("refused")
""")  # fmt: skip
    assert got["out"].strip() == "refused", got
