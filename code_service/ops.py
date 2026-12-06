"""The workspace's ops (contracts/messages/req.code.ws.schema.json; contracts/README.md "Code shots: the writer"):
open, write, read, list, run, check, stills, pack, drop. Every key read or written is under the request's
u/<owner_id>/code/<run_id>/ (an edit's earlier bundle: under u/<owner_id>/code/); the job folder is touched only
through files.py (never through a link) and every script runs in code-exec through the agent."""

import asyncio
import base64
import hashlib
import json
import logging
import os
import re
import tempfile
import zipfile
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

import agent_client
import config
import files
from files import Refused

log = logging.getLogger("code")
GEN = Path(__file__).parent / "gen"
INPUT_MAX = 200 << 20  # one input take, as a bundle's whole size
STILL_MAX = 16 << 20
PREVIEW_MAX = 88 << 10  # a small still: base64 under the reply's 120000 characters


def _schemas() -> tuple[Draft202012Validator, Draft202012Validator]:
    docs = {p.relative_to(GEN).as_posix(): json.loads(p.read_text()) for p in GEN.rglob("*.schema.json")}
    reg = Registry().with_resources((d["$id"], Resource.from_contents(d)) for d in docs.values())
    ws = docs["messages/req.code.ws.schema.json"]["$id"]
    man = docs["code/manifest.schema.json"]["$id"]
    return (
        Draft202012Validator({"$ref": ws + "#/$defs/request"}, registry=reg),
        Draft202012Validator({"$ref": man}, registry=reg),
    )


REQUEST, MANIFEST = _schemas()


def prefix(owner: str, run: str) -> str:
    return f"u/{owner}/code/{run}/"


def mine(key: str, start: str) -> str:
    """key when it is under start, else Refused (logged: a request naming another owner's key)."""
    if not key.startswith(start) or "/../" in key or key.endswith("/.."):
        log.warning("refused key %s (not under %s)", key, start)
        raise Refused("Key not under the run's folder")
    return key


def meta_path(run_id: str) -> Path:
    return config.WORK / ".meta" / f"{run_id}.json"


PACK_FILES, PACK_BYTES = 400, 60 << 20  # a style pack's limits (studio's scan refuses bigger ones first)
MANIFEST_MAX = 64 << 10  # plugin.json
# a style's files, as studio's scan allows them (code_styles.go codePackFileRe, under styles/<name>/)
# the picker's pictures (alpha.11 row 18: loop.webp): never in a job folder or a bundle
PICKER_ONLY = ("thumb.webp", "loop.webp")
STYLE_FILE = re.compile(
    r"(GUIDE\.md|index\.html|thumb\.webp|loop\.webp|[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.(js|mjs|css|json)"
    r"|fonts/[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.(woff2|ttf|otf|txt)"
    r"|assets/[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.(png|jpg|webp|svg|json))"
)


def _nofollow(path, flags):
    return os.open(path, flags | os.O_NOFOLLOW)


def _plain(path: Path, root: Path) -> bool:
    """path is under root through no link (studio's scan skips a linked pack and refuses a link in one)."""
    try:
        return path.resolve(strict=True) == root.resolve() / path.relative_to(root)
    except OSError, ValueError:
        return False


def _zip_pack(path: Path) -> tuple[dict, str] | None:
    """A .zip pack of yours: its plugin.json and the top folder its entries sit in ("" or "<name>/"), else None."""
    try:
        with zipfile.ZipFile(path) as z:
            names = z.namelist()
            top = f"{path.stem}/" if f"{path.stem}/plugin.json" in names else ""
            info = z.getinfo(top + "plugin.json")
            if info.file_size > MANIFEST_MAX:
                return None
            with z.open(info) as f:
                return json.loads(f.read(MANIFEST_MAX)), top
    except OSError, KeyError, ValueError, zipfile.BadZipFile:
        return None


def style_of(ref: dict) -> tuple[Path, str | None, dict]:
    """The style's source and manifest entry from a code-styles pack of that version, else Refused: (folder, None,
    style) for a folder, (zip, top folder, style) for a .zip of yours. Built-in packs first, then yours (studio never
    uses a pack of yours that has a built-in's name and version; a folder of yours before its .zip, as studio reads
    them)."""
    for root in config.PLUGINS:
        for src in (root / ref["pack"], root / f"{ref['pack']}.zip"):
            if not _plain(src, root):
                continue  # gone, or a link (studio never read it)
            if src.suffix == ".zip":
                got = _zip_pack(src) if src.is_file() else None
                pack, top = got if got else (None, None)
            else:
                try:
                    with open(src / "plugin.json", "rb", opener=_nofollow) as f:
                        pack, top = json.loads(f.read(MANIFEST_MAX + 1)[:MANIFEST_MAX]), None
                except OSError, ValueError:
                    pack = None
            if not pack or pack.get("kind") != "code-styles" or pack.get("version") != ref["version"]:
                continue
            for st in pack.get("styles", []):
                if st["name"] == ref["name"]:
                    if top is None and not _plain(src / "styles" / ref["name"], root):
                        raise Refused(f"Link in the style pack: styles/{ref['name']}")
                    return (src if top is not None else src / "styles" / ref["name"]), top, st
    raise Refused(f"No style {ref['pack']}/{ref['name']}@{ref['version']}")


class Workspace:
    def __init__(self, store) -> None:
        self.store = store

    async def handle(self, req: dict) -> dict:
        if bad := next(REQUEST.iter_errors(req), None):
            raise Refused(f"Bad request: {bad.json_path}: {bad.message[:200]}")
        op, run, owner = req["op"], req["run_id"], req["owner_id"]
        if op == "open":
            return await self.open(req)
        try:
            meta = json.loads(meta_path(run).read_text())
        except FileNotFoundError:
            if op == "drop":
                return {"dropped": False}
            raise agent_client.AgentError("No workspace for this run", "not_found") from None
        if meta["owner_id"] != owner:
            log.warning("refused %s of run %s: another owner", op, run)
            raise Refused("Not your workspace")
        root = Path(meta["path"])
        return await getattr(self, op)(req, meta, root)

    async def open(self, req: dict) -> dict:
        run, owner = req["run_id"], req["owner_id"]
        if meta_path(run).exists():
            meta = json.loads(meta_path(run).read_text())
            if meta["owner_id"] != owner:
                raise Refused("Not your workspace")
            if Path(meta["path"]).is_dir():
                return await self.list(req, meta, Path(meta["path"]))
            meta_path(run).unlink()  # code-exec restarted (every folder dropped): opened afresh
        here = prefix(owner, run)
        for i in req.get("inputs", []):
            mine(i["key"], here)
        if "from_bundle" in req:
            mine(req["from_bundle"], f"u/{owner}/code/")
        try:
            folder, top, style = style_of(req["style"])
        except Refused:
            if "from_bundle" not in req:
                raise
            # a re-render whose pack version is gone: the bundle's manifest says (fill)
            folder = top = style = None
        root = Path((await agent_client.call("open", run_id=run))["path"])
        try:
            inputs, style = await self.fill(req, root, (folder, top), style)
        except BaseException:
            await agent_client.call("drop", run_id=run)  # half made: its slot is free again
            raise
        helm = req["helm"] | {"inputs": {i["name"]: i["path"] for i in inputs}}
        files.write(root, "helm.json", json.dumps(helm, indent=1, ensure_ascii=False).encode())
        meta = {
            "run_id": run,
            "owner_id": owner,
            "path": str(root),
            "style": req["style"],
            "helm": helm,
            "inputs": inputs,
            "options_schema": style["options"],
            "dim": style["dim"],
            "draw_ms": style.get("draw_ms"),
        }
        tmp = meta_path(run).with_suffix(".tmp")  # written whole, then renamed: a torn file never refuses the run
        tmp.write_text(json.dumps(meta))
        tmp.replace(meta_path(run))
        await agent_client.call("own", run_id=run)
        return await self.list(req, meta, root)

    async def fill(self, req: dict, root: Path, src: tuple, style: dict | None) -> tuple[list[dict], dict]:
        """A new job folder: the style's starter (or an earlier bundle), three.js for 3D, the input takes; with the
        style (None: an earlier bundle's, read from its manifest)."""
        with tempfile.TemporaryDirectory() as tmp:
            if "from_bundle" in req:
                await self.store.fetch(req["from_bundle"], Path(tmp) / "b.zip", files.BUNDLE_BYTES)
                await asyncio.to_thread(unpack, Path(tmp) / "b.zip", root)
                if style is None:
                    style = await asyncio.to_thread(bundle_style, Path(tmp) / "b.zip")
            else:
                await asyncio.to_thread(starter, *src, req["style"]["name"], root)
            if style["dim"] == "3d":
                await asyncio.to_thread(files.write_from, root, "lib/three.module.min.js", Path(config.THREE))
            inputs = []
            for i in req.get("inputs", []):
                ext = Path(i["key"]).suffix.lower() or {"image": ".png", "audio": ".wav", "video": ".mp4"}[i["kind"]]
                rel = f"inputs/{i['name']}{ext}"
                await self.store.fetch(i["key"], Path(tmp) / "in", INPUT_MAX)
                await asyncio.to_thread(files.write_from, root, rel, Path(tmp) / "in")
                # a video's page path is its frames' folder (inputs/<name>/<n>.jpg, cut on demand by page.py)
                inputs.append(i | {"path": f"inputs/{i['name']}" if i["kind"] == "video" else rel})
        return inputs, style

    async def write(self, req: dict, meta: dict, root: Path) -> dict:
        data = req["text"].encode()
        if len(data) > files.WRITE_MAX:
            raise Refused(f"{req['path']}: over 256 KB")
        n = files.write(root, req["path"], data)
        await agent_client.call("own", run_id=req["run_id"])
        return {"bytes": n}

    async def read(self, req: dict, meta: dict, root: Path) -> dict:
        try:  # in a thread: a read never holds up every other request (the loop)
            data = await asyncio.to_thread(files.read, root, req["path"], files.WRITE_MAX)
        except FileNotFoundError:
            raise agent_client.AgentError(f"No file {req['path']}", "not_found") from None
        try:
            return {"text": data.decode(), "bytes": len(data)}
        except UnicodeDecodeError:
            raise Refused(f"Not a text file: {req['path']}") from None

    async def list(self, req: dict, meta: dict, root: Path) -> dict:
        listed = await asyncio.to_thread(
            lambda: [{"path": e.path.rstrip("/"), "bytes": e.bytes} for e in files.walk(root)]
        )
        return {"files": listed[:2000]}

    async def run(self, req: dict, meta: dict, root: Path) -> dict:
        t = req.get("timeout_s", 300)
        return await agent_client.call(
            "run", t + 10, run_id=req["run_id"], tool=req["tool"], args=req["args"], timeout_s=t
        )

    async def check(self, req: dict, meta: dict, root: Path) -> dict:
        return await agent_client.call("page", 40, run_id=req["run_id"], mode="check", times=req.get("times", []))

    async def stills(self, req: dict, meta: dict, root: Path) -> dict:
        rnd, small = req.get("round", 0), bool(req.get("previews"))
        got = await agent_client.call(
            "page", 70, run_id=req["run_id"], mode="stills", times=req["times"], round=rnd, previews=small
        )
        out, previews = [], []
        for i, s in enumerate(got.get("stills", [])):
            key = prefix(req["owner_id"], req["run_id"]) + f"stills/{rnd}-{i}.jpg"
            still = await asyncio.to_thread(files.read, root, f".helm/stills/{rnd}-{i}.jpg", STILL_MAX, True)
            await self.store.put(key, still, "image/jpeg")
            out.append({"t": s["t"], "key": key})
            if small:  # a writer that sees: each still small, in order (a missing one sends none at all)
                try:
                    small_jpg = await asyncio.to_thread(
                        files.read, root, f".helm/stills/{rnd}-{i}-s.jpg", PREVIEW_MAX, True
                    )
                    previews.append(base64.b64encode(small_jpg).decode())
                except FileNotFoundError, Refused:
                    small = False
        reply = {"stills": out, "errors": got.get("errors", [])}
        if small and previews:
            reply["previews"] = previews
        return reply

    async def pack(self, req: dict, meta: dict, root: Path) -> dict:
        here = prefix(req["owner_id"], req["run_id"])
        # plan 59 phase 6: a shot with effects (cues) reads the page's cues once more as packed; a page that fails
        # here packs without them (the writer already checked it)
        events = []
        if req.get("cues"):
            try:
                events = (await agent_client.call("page", 40, run_id=req["run_id"], mode="events")).get("events") or []
            except Exception as e:  # noqa: BLE001  (any failure only leaves the cues out)
                log.info("pack %s: no cues: %s", req["run_id"], e)
        with tempfile.TemporaryDirectory() as tmp:
            zip_path = Path(tmp) / "bundle.zip"
            manifest, body, size, sha = await asyncio.to_thread(build, req, meta, root, zip_path, events)
            await self.store.upload(here + "bundle.zip", zip_path, "application/zip")
            await self.store.put(here + "manifest.json", body, "application/json")
        summary = {k: manifest[k] for k in ("width", "height", "fps", "duration_s", "dim")}
        summary |= {"files": len(manifest["files"]), "bytes": size}
        if "draw_ms" in manifest:
            summary["draw_ms"] = manifest["draw_ms"]
        return {
            "bundle_key": here + "bundle.zip",
            "manifest_key": here + "manifest.json",
            "manifest": summary,
            "sha256": sha,
        }

    async def drop(self, req: dict, meta: dict, root: Path) -> dict:
        got = await agent_client.call("drop", run_id=req["run_id"])
        meta_path(req["run_id"]).unlink(missing_ok=True)
        return got


def build(
    req: dict, meta: dict, root: Path, zip_path: Path, events: list | None = None
) -> tuple[dict, bytes, int, str]:
    """The bundle at zip_path with its manifest.json (checked against code/manifest.schema.json; `events`: the page's
    cues): (manifest, its bytes, the zip's size, the zip's SHA-256)."""
    helm = meta["helm"]
    listed = files.pack(root, helm, zip_path)
    manifest = {
        "format": 1,
        "entry": "index.html",
        "width": helm["width"],
        "height": helm["height"],
        "fps": helm["fps"],
        "duration_s": helm["duration_s"],
        "dim": meta["dim"],
        "seed": helm["seed"],
        "style": meta["style"],
        "writer": req["writer"],
        "libs": [{"name": "three", "version": config.THREE_VERSION}] if meta["dim"] == "3d" else [],
        "files": listed,
        # a video stays a store key: the render cuts its frames into inputs/<name>/ (never copied into the bundle)
        "inputs": [
            {"take_id": i["take_id"], "path": i["path"], "kind": i["kind"]}
            | ({"key": i["key"]} if i["kind"] == "video" else {})
            for i in meta["inputs"]
        ],
        "options": helm.get("options", {}),
        "options_schema": meta["options_schema"],
        "texts": helm.get("texts", {}),
    }
    if req.get("segments"):
        manifest["segments"] = req["segments"]
    if meta.get("draw_ms") is not None:
        manifest["draw_ms"] = meta["draw_ms"]
    if events:
        manifest["events"] = events
    if bad := next(MANIFEST.iter_errors(manifest), None):
        raise Refused(f"Manifest: {bad.json_path}: {bad.message[:200]}")
    body = json.dumps(manifest, indent=1, ensure_ascii=False).encode()
    with zipfile.ZipFile(zip_path, "a", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", body)
    size = zip_path.stat().st_size
    if size > files.BUNDLE_BYTES:
        raise Refused("Bundle over 200 MB")
    h = hashlib.sha256()
    with open(zip_path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return manifest, body, size, h.hexdigest()


def bundle_style(zip_path: Path) -> dict:
    """An earlier bundle's style as its manifest packed it (options schema, 2D or 3D, draw time): a re-render of a
    style whose pack version is gone."""
    try:
        with zipfile.ZipFile(zip_path) as z:
            m = json.loads(z.read("manifest.json")[: 1 << 20])
        return {"options": m["options_schema"], "dim": m["dim"], "draw_ms": m.get("draw_ms")}
    except KeyError, ValueError, zipfile.BadZipFile:
        raise Refused("Bundle broken: no manifest") from None


def starter(src: Path, top: str | None, name: str, root: Path) -> None:
    """The style's files into the job folder, its thumb and loop left out: from its folder (a pack holds no links: studio's
    scan and the contracts check), or from a .zip of yours (styles/<name>/ entries only: plain paths, no links, within
    the pack's limits)."""
    if top is None:
        for f in sorted(src.rglob("*")):  # never into a linked folder (rglob follows none)
            rel = f.relative_to(src).as_posix()
            if f.is_file() and not f.is_symlink() and rel not in PICKER_ONLY and STYLE_FILE.fullmatch(rel):
                files.write_from(root, rel, f)
        return
    prefix = f"{top}styles/{name}/"
    try:
        with zipfile.ZipFile(src) as z:
            infos = z.infolist()
            if len(infos) > PACK_FILES + 1 or sum(i.file_size for i in infos) > PACK_BYTES:
                raise Refused("Style pack over 400 files or 60 MB")
            for i in infos:
                rel = i.filename[len(prefix) :]
                if i.is_dir() or not i.filename.startswith(prefix) or rel in PICKER_ONLY:
                    continue
                if (i.external_attr >> 16) & 0o170000 == 0o120000:
                    raise Refused(f"Link in the style pack: {i.filename}")
                if not STYLE_FILE.fullmatch(rel):
                    raise Refused(f"Not a style pack file: {i.filename}")
                with z.open(i) as f:
                    files.write(root, files.plain(rel), f.read(PACK_BYTES + 1))
    except zipfile.BadZipFile:
        raise Refused("Style pack can't be unpacked") from None


def unpack(zip_path: Path, root: Path) -> None:
    """An earlier bundle (Edit) into the folder: plain paths only, no links, within the bundle limits."""
    with zipfile.ZipFile(zip_path) as z:
        infos = z.infolist()
        if len(infos) > files.BUNDLE_FILES + 1 or sum(i.file_size for i in infos) > files.BUNDLE_BYTES:
            raise Refused("Bundle over 300 files or 200 MB")
        for i in infos:
            if i.is_dir() or i.filename == "manifest.json":
                continue
            if (i.external_attr >> 16) & 0o170000 == 0o120000:
                raise Refused(f"Link in the bundle: {i.filename}")
            with z.open(i) as src:
                files.write(root, files.plain(i.filename), src.read())
