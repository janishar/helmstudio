"""code-exec's agent (plan 59 phase 2, contracts/README.md "Code shots: the writer"). The one process in code-exec
that is not a job: root with only SETUID, SETGID, CHOWN, FOWNER and KILL, no network, no secrets. It answers
code_service (one JSON line each way) on a Unix socket in /work/.agent (0700, uid code's), and runs every script and
the stills browser as the job's slot user (job0..job7: no new privileges, no capabilities, a cleared environment,
rlimits, two cores), in /work/slot<n>/<run_id>/ (the job user's, group code, 2770). A slot is reused only after its
folder is gone and its user's processes are killed."""

import asyncio
import inspect
import json
import os
import signal
import stat
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import psutil

WORK = Path(os.environ.get("CODE_WORK", "/work"))
SLOTS = int(os.environ.get("CODE_SLOTS", "8"))
JOB_UID = int(os.environ.get("CODE_JOB_UID", "20000"))  # job<n> = JOB_UID + n (its own group, the same number)
CODE_UID = int(os.environ.get("CODE_UID", "10001"))  # code_service's user and group
# per job (plan 59, the sandbox): CPU seconds and wall seconds per script, memory (the job's processes' RSS),
# processes, one file, the folder, cores, and idle time before its folder is dropped
CPU_S = int(os.environ.get("CODE_CPU_S", "300"))
WALL_S = int(os.environ.get("CODE_WALL_S", "600"))
MEM_MB = int(os.environ.get("CODE_MEM_MB", "2048"))
NPROC = int(os.environ.get("CODE_NPROC", "128"))
FILE_MB = int(os.environ.get("CODE_FILE_MB", "200"))
DISK_MB = int(os.environ.get("CODE_DISK_MB", "1024"))
CORES = int(os.environ.get("CODE_CORES", "2"))
IDLE_S = int(os.environ.get("CODE_IDLE_S", "3600"))
PAGE_NPROC = int(os.environ.get("CODE_PAGE_NPROC", "400"))  # the stills browser: Chromium's threads count as tasks
TAIL = 8192
TOOLS = {
    "python": ["/opt/tools/venv/bin/python"],
    "node": ["/opt/tools/node/bin/node"],
    "esbuild": ["/opt/tools/node_modules/.bin/esbuild"],
    "ffmpeg": ["/usr/bin/ffmpeg", "-nostdin"],
}
PAGE = [sys.executable, str(Path(__file__).with_name("page.py"))]
SETPRIV = "/usr/bin/setpriv"


@dataclass
class Job:
    run_id: str
    slot: int
    path: Path
    last: float = field(default_factory=time.monotonic)
    busy: bool = False

    @property
    def uid(self) -> int:
        return JOB_UID + self.slot


jobs: dict[str, Job] = {}
slots_lock = threading.Lock()  # open and drop run in threads: one slot never goes to two jobs


class Refused(Exception):
    def __init__(self, error: str, code: str = "refused") -> None:
        super().__init__(error)
        self.code = code


def as_job(uid: int, argv: list[str]) -> list[str]:
    """argv run as the job user: its own uid and group, no other groups, no capabilities, no new privileges."""
    return [
        SETPRIV,
        f"--reuid={uid}",
        f"--regid={uid}",
        "--clear-groups",
        "--inh-caps=-all",
        "--no-new-privs",
        "--",
        "/bin/sh",
        "-c",
        'umask 007 && exec "$0" "$@"',
        *argv,
    ]


def limits(slot: int, nproc: int = NPROC) -> list[str]:
    """The job's rlimits and cores, set as root before setpriv drops to the job user (inherited across it): CPU
    seconds (SIGXCPU, then SIGKILL), processes of the job user (a fork bomb hits only it), one file's size, no core
    files, two cores. No preexec_fn: the agent has threads."""
    cpus = sorted(os.sched_getaffinity(0)) if hasattr(os, "sched_getaffinity") else list(range(os.cpu_count() or 1))
    cores = sorted({cpus[(slot * CORES + i) % len(cpus)] for i in range(CORES)})
    return [
        "/usr/bin/prlimit",
        f"--cpu={CPU_S}:{CPU_S + 5}",
        f"--nproc={nproc}",
        f"--fsize={FILE_MB << 20}",
        "--core=0",
        "--",
        "/usr/bin/taskset",
        "-c",
        ",".join(map(str, cores)),
    ]


def procs(uid: int) -> list[psutil.Process]:
    """The job user's live processes (zombies are the init's to reap: compose runs code-exec with init)."""
    out = []
    for p in psutil.process_iter(["uids", "status"]):
        try:
            if p.info["uids"] and p.info["uids"].real == uid and p.info["status"] != psutil.STATUS_ZOMBIE:
                out.append(p)
        except psutil.Error:
            pass
    return out


def kill_user(uid: int) -> None:
    """Every process of the job user killed (kill -9 -1 as that user, until none is left)."""
    for _ in range(20):
        if not procs(uid):
            return
        os.spawnv(os.P_WAIT, SETPRIV, as_job(uid, ["/bin/sh", "-c", "kill -9 -1"]))
        time.sleep(0.05)


def own(path: Path, uid: int) -> int:
    """Top down: every folder made the job's (group code, 2770) before it is read, every file and link the job's;
    the folder's bytes (blocks) back. Never follows a link (lchown)."""
    total = 0

    def rec(d: str) -> None:
        nonlocal total
        os.lchown(d, uid, CODE_UID)
        os.chmod(d, 0o2770)  # FOWNER: a folder the job closed is opened to the group again
        for e in os.scandir(d):
            st = e.stat(follow_symlinks=False)
            total += st.st_blocks * 512
            if stat.S_ISDIR(st.st_mode):
                rec(e.path)
            else:
                os.lchown(e.path, uid, CODE_UID)

    rec(str(path))
    return total


def remove(path: Path) -> None:
    """The folder and everything in it, whatever the job did to its modes (each folder taken back first)."""
    if not os.path.lexists(path):
        return

    def rec(d: str) -> None:
        if os.geteuid() == 0:
            os.lchown(d, 0, 0)
        os.chmod(d, 0o700)
        for e in os.scandir(d):
            if e.is_dir(follow_symlinks=False):
                rec(e.path)
            else:
                os.unlink(e.path)
        os.rmdir(d)

    rec(str(path))


def job_of(args: dict) -> Job:
    job = jobs.get(str(args.get("run_id")))
    if not job:
        raise Refused("No workspace for this run", "not_found")
    job.last = time.monotonic()
    return job


def op_open(args: dict) -> dict:
    with slots_lock:
        return _open(args)


def _open(args: dict) -> dict:
    run_id = str(args["run_id"])
    if not run_id.replace("-", "").isalnum() or len(run_id) != 36:
        raise Refused("Not a run id")
    if run_id in jobs:
        return {"slot": jobs[run_id].slot, "path": str(jobs[run_id].path)}
    free = sorted(set(range(SLOTS)) - {j.slot for j in jobs.values()})
    if not free:
        raise Refused("Every workspace is busy", "busy")
    slot = free[0]
    kill_user(JOB_UID + slot)
    top = WORK / f"slot{slot}"
    top.mkdir(mode=0o711, exist_ok=True)
    for old in os.listdir(top):  # what a crash left behind
        remove(top / old)
    path = top / run_id
    path.mkdir(mode=0o700)
    os.chown(path, JOB_UID + slot, CODE_UID)
    os.chmod(path, 0o2770)
    jobs[run_id] = Job(run_id, slot, path)
    return {"slot": slot, "path": str(path)}


def op_own(args: dict) -> dict:
    job = job_of(args)
    return {"bytes": own(job.path, job.uid)}


async def spawn(job: Job, argv: list[str], timeout: float, mem_mb: int = MEM_MB, nproc: int = NPROC) -> dict:
    """argv as the job's user in its folder, watched: wall time, the user's processes' memory and the folder's size;
    leftovers killed when it ends. {exit, out, err, seconds, killed?}: out and err are their last 8 KB."""
    env = {
        "PATH": "/opt/tools/bin:/usr/local/bin:/usr/bin:/bin",
        "HOME": str(job.path),
        "LANG": "C.UTF-8",
        "TMPDIR": str(job.path / ".tmp"),
        # numeric libraries start a thread per CPU of the machine, not of the job: its own cores
        "OMP_NUM_THREADS": str(CORES),
        "OPENBLAS_NUM_THREADS": str(CORES),
        "PLAYWRIGHT_BROWSERS_PATH": "/ms-playwright",
    }
    (job.path / ".tmp").mkdir(exist_ok=True)
    os.chown(job.path / ".tmp", job.uid, CODE_UID)
    start = time.monotonic()
    proc = await asyncio.create_subprocess_exec(
        *limits(job.slot, nproc),
        *as_job(job.uid, argv),
        cwd=job.path,
        env=env,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=True,
    )
    tails = {"out": bytearray(), "err": bytearray()}

    async def drain(stream, name: str) -> None:
        while chunk := await stream.read(65536):
            buf = tails[name]
            buf += chunk
            del buf[:-TAIL]

    readers = [asyncio.create_task(drain(proc.stdout, "out")), asyncio.create_task(drain(proc.stderr, "err"))]
    killed, checked = None, start
    while proc.returncode is None:
        try:
            await asyncio.wait_for(proc.wait(), 0.5)
            break
        except TimeoutError:
            pass
        now = time.monotonic()
        rss = sum(p.memory_info().rss for p in procs(job.uid) if p.is_running())
        if now - start > timeout:
            killed = "time"
        elif rss > mem_mb << 20:
            killed = "memory"
        elif now - checked >= 2:
            checked = now
            if await asyncio.to_thread(own, job.path, job.uid) > DISK_MB << 20:
                killed = "disk"
        if killed:
            await asyncio.to_thread(kill_user, job.uid)
    await proc.wait()
    await asyncio.to_thread(kill_user, job.uid)  # a process left behind (a daemon, a fork) goes with the script
    await asyncio.gather(*readers)
    if not killed and await asyncio.to_thread(own, job.path, job.uid) > DISK_MB << 20:
        killed = "disk"
    if not killed and proc.returncode in (-signal.SIGXCPU, -signal.SIGKILL) and time.monotonic() - start < timeout:
        killed = "cpu" if proc.returncode == -signal.SIGXCPU else None
    out = {
        "exit": proc.returncode,
        "out": tails["out"].decode(errors="replace"),
        "err": tails["err"].decode(errors="replace"),
        "seconds": round(time.monotonic() - start, 3),
    }
    if killed:
        out["killed"] = killed
    return out


def snapshot(path: Path) -> dict[str, tuple[int, int]]:
    """Every file under path (hidden parts left out): (mtime in ns, size)."""
    out = {}
    for d, dirs, names in os.walk(path):
        dirs[:] = sorted(x for x in dirs if not x.startswith("."))
        for f in names:
            if not f.startswith("."):
                st = os.lstat(os.path.join(d, f))
                out[os.path.relpath(os.path.join(d, f), path)] = (st.st_mtime_ns, st.st_size)
    return out


async def busy(job: Job, make):
    if job.busy:
        raise Refused("A script is already running in this workspace", "busy")
    job.busy = True
    try:
        return await make()
    finally:
        job.busy, job.last = False, time.monotonic()


async def op_run(args: dict) -> dict:
    job = job_of(args)
    tool, argv = args.get("tool"), args.get("args") or []
    if tool not in TOOLS or not isinstance(argv, list) or not all(isinstance(a, str) for a in argv):
        raise Refused("tool: python, node, esbuild or ffmpeg")
    before = await asyncio.to_thread(snapshot, job.path)
    got = await busy(job, lambda: spawn(job, TOOLS[tool] + argv, min(int(args.get("timeout_s") or CPU_S), WALL_S)))
    after = await asyncio.to_thread(snapshot, job.path)
    return got | {"changed": sorted(p for p, v in after.items() if before.get(p) != v)[:300]}


async def op_page(args: dict) -> dict:
    """check or stills: page.py as the job user (Chromium with SwiftShader, the page served from the folder only)."""
    job = job_of(args)
    mode = args.get("mode")
    if mode not in ("check", "stills"):
        raise Refused("mode: check or stills")
    req = {
        "mode": mode,
        "times": args.get("times") or [],
        "round": int(args.get("round") or 0),
        "previews": args.get("previews") is True,
    }
    cap = 30 if mode == "check" else 60
    # our own page.py, not the AI's code: Chromium's processes and threads count against nproc, so it gets PAGE_NPROC
    got = await busy(job, lambda: spawn(job, [*PAGE, json.dumps(req)], cap, max(MEM_MB, 2048), PAGE_NPROC))
    if got.get("killed"):
        raise Refused(f"{mode}: stopped ({got['killed']})", "caps")
    try:
        return json.loads(got["out"].strip().splitlines()[-1])
    except IndexError, ValueError:
        raise Refused(f"{mode}: {(got['err'].strip().splitlines() or ['no answer'])[-1][:300]}", "internal") from None


def op_drop(args: dict) -> dict:
    with slots_lock:
        return _drop(args)


def _drop(args: dict) -> dict:
    job = jobs.pop(str(args.get("run_id")), None)
    if not job:
        return {"dropped": False}
    kill_user(job.uid)
    remove(job.path)
    return {"dropped": True}


OPS = {"open": op_open, "own": op_own, "run": op_run, "page": op_page, "drop": op_drop}


async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        line = await reader.readline()
        try:
            args = json.loads(line)
            fn = OPS[args["op"]]
            got = await fn(args) if inspect.iscoroutinefunction(fn) else await asyncio.to_thread(fn, args)
        except Refused as e:
            got = {"error": str(e), "code": e.code}
        except (KeyError, ValueError, TypeError) as e:
            got = {"error": f"Bad request: {e}", "code": "refused"}
        except Exception as e:  # noqa: BLE001 — answered and logged, never fatal
            print(f"agent: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            got = {"error": "Workspace error", "code": "internal"}
        writer.write(json.dumps(got).encode() + b"\n")
        await writer.drain()
    finally:
        writer.close()


async def sweep() -> None:
    """A job idle for IDLE_S is dropped (its folder and processes); /work/.healthy (root's, 0644: no job may write
    it) is touched every 5 s for the health check."""
    n = 0
    while True:
        (WORK / ".healthy").touch()
        await asyncio.sleep(5)
        n += 1
        if n % 12 == 0:
            for job in [j for j in jobs.values() if not j.busy and time.monotonic() - j.last > IDLE_S]:
                await asyncio.to_thread(op_drop, {"run_id": job.run_id})


def private(d: Path) -> None:
    """d made code's own 0700 folder (taken back and emptied first when it is there)."""
    if d.exists():
        remove(d)
    d.mkdir(mode=0o700)


async def main() -> None:
    os.setgroups([CODE_UID])  # group code: the jobs' folders are 2770 jobN:code (no DAC_OVERRIDE here)
    os.chown(WORK, 0, 0)
    os.chmod(WORK, 0o711)
    for n in range(SLOTS):  # a restart: every slot starts empty, every job user's processes killed
        kill_user(JOB_UID + n)
        remove(WORK / f"slot{n}")
    sock = WORK / ".agent"
    private(sock)
    if not (WORK / ".meta").exists():  # code_service's notes on each job (outside every job's reach)
        (WORK / ".meta").mkdir(mode=0o700)
        os.chown(WORK / ".meta", CODE_UID, CODE_UID)
    server = await asyncio.start_unix_server(handle, path=str(sock / "agent.sock"), limit=4 << 20)
    os.chown(sock / "agent.sock", CODE_UID, CODE_UID)
    os.chmod(sock / "agent.sock", 0o600)
    os.chown(sock, CODE_UID, CODE_UID)
    asyncio.create_task(sweep())
    print(f"agent: {SLOTS} slots on {sock / 'agent.sock'}", flush=True)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
