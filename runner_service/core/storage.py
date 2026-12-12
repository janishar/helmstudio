"""Settings › Storage (plan 78; contracts/README.md "Storage"): the host's disk use, measured by the supervising runner
(RUNNER_PLUGINS on) and published as `storage` on its hosts key (registry.schema.json `$defs/host` `storage`).

- Sizes are allocated bytes (st_blocks × 512); walks use lstat and never follow a link; every inode counts once per
  measure, so a link into another models folder, a hard link or the VM folder inside the app's home never counts twice.
- A top-level model folder that is a link (or holds links) counts on its target's volume, its target walked without
  following further links; a dangling one (a drive unplugged) is `connected: false` with its last measured bytes
  (kept in <cache>/storage-seen.json).
- Top-level folders map to the models keys (every env's on this host) by their variants' and add-ons' `dir`; `loras/`
  is helmstudio's (in the models total, no item); the rest is `other`.
- Caches: <cache>/loras' copies and hf-xet; `clear` deletes those not touched for RECENT seconds (a run in progress
  touches its LoRA: core.lora.Library.path), never the model hashes or a model file."""

import asyncio
import contextlib
import json
import logging
import os
import shutil
import stat
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

import config
from core import models
from core import pack as packs

log = logging.getLogger("storage")

LIMIT = 300  # seconds a measure may walk; what it counted stands
RECENT = 3600  # seconds: a cache file touched since is kept by clear (in use)


def volume(path: Path) -> tuple[str, str]:
    """(name, mount point) of the volume holding `path`: /Volumes/<X> → X; else This Mac on macOS (the data volume is
    the system's), else the mount point. A seam for tests."""
    parts = Path(path).parts
    if parts[:2] == ("/", "Volumes") and len(parts) > 2:
        return parts[2][:80], f"/Volumes/{parts[2]}"
    if sys.platform == "darwin":
        return "This Mac", "/"
    p = Path(os.path.abspath(path))
    while not os.path.ismount(p) and p != p.parent:
        p = p.parent
    return str(p)[:80], str(p)


class Walk:
    """Allocated bytes under paths, each inode once, until the deadline."""

    def __init__(self, limit: float = LIMIT) -> None:
        self.deadline, self.seen, self.late = time.monotonic() + limit, set(), False

    def _new(self, st: os.stat_result) -> bool:
        k = (st.st_dev, st.st_ino)
        if k in self.seen:
            return False
        self.seen.add(k)
        return True

    def size(self, path: Path, links: list | None = None) -> int:
        """Bytes under `path` (a link itself counts nothing); links met are added to `links`."""
        try:
            st = os.lstat(path)
        except OSError:
            return 0
        if stat.S_ISLNK(st.st_mode):
            if links is not None:
                links.append(Path(path))
            return 0
        if not self._new(st):
            return 0
        total, dirs = st.st_blocks * 512, [str(path)] if stat.S_ISDIR(st.st_mode) else []
        while dirs:
            if time.monotonic() > self.deadline:
                self.late = True
                break
            with contextlib.suppress(OSError), os.scandir(dirs.pop()) as it:
                for e in it:
                    try:
                        st = e.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if stat.S_ISLNK(st.st_mode):
                        if links is not None:
                            links.append(Path(e.path))
                    elif self._new(st):
                        total += st.st_blocks * 512
                        if stat.S_ISDIR(st.st_mode):
                            dirs.append(e.path)
        return total


def owners(values: list[dict]) -> dict[str, dict]:
    """casefolded top-level folder → {model, variant?, title}, from models values: a folder of one variant (or
    add-on) is that one ("<model> · <variant title>" when the model has several variants); a folder several share
    is the model's."""
    by: dict[str, list] = {}
    for value in values:
        for m in value.get("models", []):
            vs = m.get("variants", [])
            for v in vs:
                by.setdefault(v["dir"].split("/")[0].casefold(), []).append(
                    (m, v["id"], v.get("title", v["id"]) if len(vs) > 1 else None)
                )
            for a in m.get("addons", []):
                by.setdefault(a["dir"].split("/")[0].casefold(), []).append((m, None, a["title"]))
    out = {}
    for top, found in by.items():
        found = list({(m["id"], v, t): (m, v, t) for m, v, t in found}.values())  # two envs publish one model
        m, vid, sub = found[0] if len({(x[1], x[2]) for x in found}) == 1 else (found[0][0], None, None)
        out[top] = (
            {"model": m["id"]}
            | ({"variant": vid} if vid else {})
            | {"title": (m["title"] + (f" · {sub}" if sub else ""))[:120]}
        )
    return out


def app_paths() -> dict[str, Path]:
    return {k: Path(v).expanduser() for k, v in (("vm", config.APP_VM), ("bundle", config.APP_BUNDLE),
                                                ("home", config.APP_HOME)) if v}  # fmt: skip


def measure(values: list[dict], part=lambda v: None, limit: float = LIMIT) -> dict:
    """The `storage` value (without measured_at); `part(value)` gets it as each part lands: disks, then caches and
    app, then models. `values`: this host's models values."""
    w, disks, vol = Walk(limit), {}, {}  # vol: disk name → helmstudio's bytes there
    roots, apps = packs.roots(), app_paths()

    def disk(path: Path) -> str:
        name, root = volume(path)
        d = disks.setdefault(root, {"name": name, "root": packs.shown(Path(root))[:400], "connected": False})
        if not d["connected"] and os.path.isdir(root):
            u = shutil.disk_usage(root)
            d |= {"connected": True, "total_bytes": u.total, "free_bytes": u.free}
        return name

    def real(p: Path) -> Path:
        return p.resolve() if p.exists() else p

    for p in [r for _, r in roots] + [config.CACHE] + list(apps.values()):
        disk(real(p))

    def listed() -> list[dict]:
        return [dict(d) for d in sorted(disks.values(), key=lambda d: (d["root"] != "/", not d["connected"]))][:16]

    out = {"measuring": True, "disks": listed()}
    part(dict(out))

    def add(path: Path, b: int) -> int:
        n = disk(real(path))
        vol[n] = vol.get(n, 0) + b
        return b

    lo = config.CACHE / "loras"
    loras = sum(add(f, w.size(f)) for g in ("*.safetensors", "*.part*") for f in lo.glob(g))
    downloads = add(config.CACHE / "hf-xet", w.size(config.CACHE / "hf-xet"))
    out["caches"] = {"bytes": loras + downloads, "loras": loras, "downloads": downloads,
                     "path": packs.shown(config.CACHE)[:400]}  # fmt: skip
    if apps:
        app = {"envs": w.size(apps["home"] / "venvs")} if "home" in apps else {}
        for k, p in apps.items():  # vm and bundle first: the home's walk skips them when inside it
            app[k] = add(p, w.size(p) + (app["envs"] if k == "home" else 0))
        out["app"] = (
            {"bytes": sum(app.get(k, 0) for k in ("home", "vm", "bundle"))}
            | app
            | {"path": packs.shown(apps.get("home") or next(iter(apps.values())))[:400]}
        )
    out["disks"] = listed()
    part(dict(out))

    seen_file = config.CACHE / "storage-seen.json"
    try:
        last = json.loads(seen_file.read_text())
    except OSError, ValueError:
        last = {}
    own, here = owners(values), disk(real(roots[0][1]))
    items, other, lora_bytes, tops, later, now = [], {"count": 0, "bytes": 0}, 0, set(), [], {}
    on_disk: dict[str, list] = {}  # models.disks: name → [bytes, connected]

    def record(p: Path, b: dict[str, int], connected: bool) -> None:
        """One top-level entry: `b` its bytes by disk name."""
        nonlocal lora_bytes
        total, name = sum(b.values()), max(b, key=b.get)
        shown = packs.shown(p)[:400]
        if connected:
            now[shown] = total
        if p.name == "loras":
            lora_bytes += total
        elif m := own.get(p.name.casefold()):
            items.append(m | {"bytes": total, "disk": name, "here": name == here, "connected": connected,
                              "path": shown})  # fmt: skip
        else:
            other["count"], other["bytes"] = other["count"] + 1, other["bytes"] + total
            return
        for n, x in b.items():
            d = on_disk.setdefault(n, [0, connected])
            d[0] += x
            if connected:
                vol[n] = vol.get(n, 0) + x

    for text, root in roots:
        if not root.is_dir():  # an unplugged folder: what it held, at its last sizes
            for name in models.seen.get(packs.folder_id(text), []):
                record(root / name, {disk(root): last.get(packs.shown(root / name), 0)}, False)
            continue
        with contextlib.suppress(OSError):
            for e in sorted(os.scandir(root), key=lambda e: e.name):
                p = Path(e.path)
                if e.name.startswith("."):
                    continue
                if e.is_symlink():
                    later.append(p)
                    continue
                tops.add(p.resolve())
                links = []
                b = {disk(p): w.size(p, links)}
                for link in links:  # links inside it: their targets, once, on their own volume
                    if (t := link.resolve()).exists():
                        n = disk(t)
                        b[n] = b.get(n, 0) + w.size(t)
                record(p, b, True)
    for p in later:
        t = p.resolve()
        if t in tops:  # a link to another listed folder's model (or a second link to one): counted there
            continue
        tops.add(t)
        if t.exists():
            record(p, {disk(t): w.size(t)}, True)
        else:
            record(p, {disk(t): last.get(packs.shown(p), 0)}, False)
    if w.late:
        log.warning("storage: the measure stopped after %d s; the sizes so far stand", limit)
    with contextlib.suppress(OSError):
        seen_file.write_text(json.dumps(last | now))

    items.sort(key=lambda x: -x["bytes"])
    out["models"] = {
        "bytes": sum(x["bytes"] for x in items) + lora_bytes,
        "disks": [{"disk": n, "bytes": b, "here": n == here, "connected": c} for n, (b, c) in on_disk.items()][:16],
        "items": items[:500],
        "other": other | {"path": packs.shown(roots[0][1])[:400]},
    }
    for d in disks.values():
        if d["connected"]:
            d["app_bytes"] = vol.get(d["name"], 0)
    out |= {"measuring": False, "disks": listed()}
    part(out)
    return out


def clear() -> None:
    """Delete the LoRA copies and hf-xet leftovers not touched for RECENT seconds; never a hash index or model file."""
    old = time.time() - RECENT
    lo = config.CACHE / "loras"
    for f in [*lo.glob("*.safetensors"), *lo.glob("*.part*")]:
        with contextlib.suppress(OSError):
            if f.lstat().st_mtime < old:
                f.unlink()
    xet = config.CACHE / "hf-xet"
    try:
        newest = max((os.lstat(os.path.join(d, f)).st_mtime for d, _, fs in os.walk(xet) for f in fs), default=0)
    except OSError:  # a file went while looking: a download is at work
        return
    if newest < old:  # a download writes there now: leave it (messaging.models empties it after every job)
        shutil.rmtree(xet, ignore_errors=True)


class Meter:
    """The measure and clear asks (req.runner.storage): one at a time in a thread; a measure asked while one runs is
    folded into it, a clear runs after it. `value` is the hosts key's `storage`."""

    def __init__(self, values, put) -> None:
        self.values, self.put = values, put  # async () → this host's models values; async () → write the hosts key
        self.value: dict | None = None
        self.task: asyncio.Task | None = None
        self.clearing = False

    def ask(self, action: str) -> None:
        self.clearing = self.clearing or action == "clear"
        if self.task is None or self.task.done():
            self.task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()

        def part(v: dict) -> None:
            at = {"measured_at": t} if (t := (self.value or {}).get("measured_at")) else {}
            self.value = v | at
            asyncio.run_coroutine_threadsafe(self.put(), loop)

        while True:
            clearing, self.clearing = self.clearing, False
            try:
                if clearing:
                    await asyncio.to_thread(clear)
                v = await asyncio.to_thread(measure, await self.values(), part)
                self.value = v | {"measured_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")}
            except Exception:
                log.exception("storage measure failed")
                if self.value:
                    self.value = self.value | {"measuring": False}
            await self.put()
            if not self.clearing:
                return
