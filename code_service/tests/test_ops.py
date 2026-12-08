"""The workspace's ops with a fake store and a fake agent: requests are checked against req.code.ws, every key and
workspace belongs to the request's owner and run, pack writes a manifest that passes code/manifest.schema.json."""

import json
import uuid
from pathlib import Path

import pytest

import agent_client
import config
import ops
from files import Refused

OWNER, OTHER = str(uuid.uuid4()), str(uuid.uuid4())
STYLE = {"pack": "code-styles", "name": "cutline", "version": "1.1.0"}
HELM = {
    "width": 1920,
    "height": 1080,
    "fps": 24,
    "duration_s": 6,
    "dim": "2d",
    "seed": 7,
    "options": {},
    "texts": {"title": "Hello"},
}


class FakeStore:
    def __init__(self) -> None:
        self.put_keys: dict[str, bytes] = {}

    async def fetch(self, key, path: Path, limit):
        path.write_bytes(self.put_keys.get(key, b"\x89PNG fake"))  # a bundle packed here, else a picture
        return path.stat().st_size

    async def put(self, key, data, content_type):
        self.put_keys[key] = data

    async def upload(self, key, path: Path, content_type):
        self.put_keys[key] = path.read_bytes()


@pytest.fixture
def ws(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "WORK", tmp_path)
    (tmp_path / ".meta").mkdir()
    plugins = Path(__file__).parent.parent.parent / "plugins"
    monkeypatch.setattr(config, "PLUGINS", [plugins])

    async def call(op, timeout=30, **args):
        if op == "open":
            p = tmp_path / "slot0" / args["run_id"]
            p.mkdir(parents=True, exist_ok=True)
            return {"slot": 0, "path": str(p)}
        if op == "drop":
            return {"dropped": True}
        if op == "page" and args.get("mode") == "events":
            return {"events": [{"t": 0.5, "type": "hit"}], "errors": []}
        return {"bytes": 0}

    monkeypatch.setattr(agent_client, "call", call)
    return ops.Workspace(FakeStore())


def req(op, run, owner=OWNER, **kw):
    return {"op": op, "run_id": run, "owner_id": owner, **kw}


async def open_run(ws, run, **kw):
    return await ws.handle(req("open", run, style=STYLE, helm=HELM, **kw))


async def test_requests_are_checked(ws):
    run = str(uuid.uuid4())
    for bad in (
        req("write", run, path="../x.js", text="x"),
        req("run", run, tool="bash", args=["-c", "id"]),
        req("read", run, path="/etc/passwd"),
        {"op": "list", "run_id": run},
    ):
        with pytest.raises(Refused, match="Bad request"):
            await ws.handle(bad)


async def test_keys_and_workspaces_are_the_owners(ws):
    run = str(uuid.uuid4())
    other_key = f"u/{OTHER}/code/{run}/in/logo.png"
    inputs = [{"name": "logo", "take_id": str(uuid.uuid4()), "key": other_key, "kind": "image"}]
    with pytest.raises(Refused, match="Key not under"):
        await open_run(ws, run, inputs=inputs)
    with pytest.raises(Refused, match="Key not under"):
        await open_run(ws, run, from_bundle=f"u/{OTHER}/code/{uuid.uuid4()}/bundle.zip")
    await open_run(ws, run)
    with pytest.raises(Refused, match="Not your workspace"):
        await ws.handle(req("read", run, owner=OTHER, path="index.html"))
    with pytest.raises(Refused, match="Not your workspace"):
        await ws.handle(req("drop", run, owner=OTHER))
    with pytest.raises(agent_client.AgentError, match="No workspace"):
        await ws.handle(req("list", str(uuid.uuid4())))


async def test_open_write_read_pack_drop(ws, tmp_path):
    run = str(uuid.uuid4())
    key = f"u/{OWNER}/code/{run}/in/logo.png"
    got = await open_run(ws, run, inputs=[{"name": "logo", "take_id": str(uuid.uuid4()), "key": key, "kind": "image"}])
    names = {f["path"] for f in got["files"]}
    assert {"index.html", "helm.json", "GUIDE.md", "inputs/logo.png"} <= names
    assert not {"thumb.webp", "loop.webp"} & names  # the picker's pictures (alpha.11 row 18)
    assert (await ws.handle(req("open", run, style=STYLE, helm=HELM)))["files"] == got["files"]  # open again: the same
    helm = json.loads((await ws.handle(req("read", run, path="helm.json")))["text"])
    assert helm["inputs"] == {"logo": "inputs/logo.png"} and helm["texts"] == {"title": "Hello"}
    assert (await ws.handle(req("write", run, path="scenes/1.js", text="export {}")))["bytes"] == 9
    with pytest.raises(Refused, match="over 256 KB"):
        await ws.handle(req("write", run, path="big.js", text="é" * 140000))
    packed = await ws.handle(req("pack", run, writer={"provider": "p", "model": "m"}, style=STYLE, cues=True))
    assert packed["bundle_key"] == f"u/{OWNER}/code/{run}/bundle.zip"
    manifest = json.loads(ws.store.put_keys[packed["manifest_key"]])
    assert not list(ops.MANIFEST.iter_errors(manifest))
    assert manifest["inputs"][0]["path"] == "inputs/logo.png" and manifest["options_schema"]
    assert packed["manifest"]["files"] == len(manifest["files"]) and "GUIDE.md" not in str(manifest["files"])
    assert manifest["events"] == [{"t": 0.5, "type": "hit"}]  # plan 59 phase 6: the page's cues
    assert await ws.handle(req("drop", run)) == {"dropped": True}
    assert await ws.handle(req("drop", run)) == {"dropped": False}


async def test_an_svg_input_lands_as_svg(ws):
    """Plan 65 phase 5: an SVG take's copy (…/in/<name>.svg) is inputs/<name>.svg, helm.json's path says so."""
    run = str(uuid.uuid4())
    key = f"u/{OWNER}/code/{run}/in/logo.svg"
    got = await open_run(ws, run, inputs=[{"name": "logo", "take_id": str(uuid.uuid4()), "key": key, "kind": "image"}])
    assert "inputs/logo.svg" in {f["path"] for f in got["files"]}
    helm = json.loads((await ws.handle(req("read", run, path="helm.json")))["text"])
    assert helm["inputs"] == {"logo": "inputs/logo.svg"}


async def test_an_unknown_style_is_refused(ws):
    with pytest.raises(Refused, match="No style"):
        await ws.handle(req("open", str(uuid.uuid4()), style=STYLE | {"version": "9.9.9"}, helm=HELM))


async def test_a_video_input_stays_a_key_and_its_page_path_is_a_folder(ws):
    run, take = str(uuid.uuid4()), str(uuid.uuid4())
    key = f"u/{OWNER}/code/{run}/in/clip.mp4"
    got = await open_run(ws, run, inputs=[{"name": "clip", "take_id": take, "key": key, "kind": "video"}])
    assert "inputs/clip.mp4" in {f["path"] for f in got["files"]}
    helm = json.loads((await ws.handle(req("read", run, path="helm.json")))["text"])
    assert helm["inputs"] == {"clip": "inputs/clip"}  # the page reads inputs/clip/<n>.jpg
    packed = await ws.handle(req("pack", run, writer=None, style=STYLE))
    manifest = json.loads(ws.store.put_keys[packed["manifest_key"]])
    assert not list(ops.MANIFEST.iter_errors(manifest))
    assert manifest["inputs"] == [{"take_id": take, "path": "inputs/clip", "kind": "video", "key": key}]
    assert not any(f["path"].endswith(".mp4") for f in manifest["files"])  # never copied into the bundle


async def test_stills_answer_small_previews_only_when_asked(ws, monkeypatch):
    run = str(uuid.uuid4())
    await open_run(ws, run)
    root = Path(json.loads(ops.meta_path(run).read_text())["path"])
    (root / ".helm/stills").mkdir(parents=True)
    for name in ("0-0.jpg", "0-0-s.jpg"):
        (root / ".helm/stills" / name).write_bytes(b"\xff\xd8\xff" + name.encode())
    asked = []

    async def call(op, timeout=30, **args):
        asked.append(args)
        return {"stills": [{"t": 1, "path": ".helm/stills/0-0.jpg"}], "errors": []}

    monkeypatch.setattr(agent_client, "call", call)
    got = await ws.handle(req("stills", run, times=[1], previews=True))
    assert asked[-1]["previews"] is True and len(got["previews"]) == 1
    assert ops.base64.b64decode(got["previews"][0]).endswith(b"0-0-s.jpg")
    got = await ws.handle(req("stills", run, times=[1]))
    assert asked[-1]["previews"] is False and "previews" not in got


async def test_a_re_render_of_a_style_whose_version_is_gone_reads_the_bundles_manifest(ws):
    # plan 59 phase 4: the bundle carries its own files; its manifest says the options schema and 2D or 3D
    first, again = str(uuid.uuid4()), str(uuid.uuid4())
    await open_run(ws, first)
    bundle = (await ws.handle(req("pack", first, writer={"provider": "p", "model": "m"}, style=STYLE)))["bundle_key"]
    gone = STYLE | {"version": "0.0.1"}
    got = await ws.handle(req("open", again, style=gone, helm=HELM | {"options": {}}, from_bundle=bundle))
    assert {"index.html", "helm.json"} <= {f["path"] for f in got["files"]}
    packed = await ws.handle(req("pack", again, writer=None, style=gone))
    manifest = json.loads(ws.store.put_keys[packed["manifest_key"]])
    assert not list(ops.MANIFEST.iter_errors(manifest))
    assert manifest["options_schema"] and manifest["style"] == gone and manifest["writer"] is None
    # a new shot's style must be there: only a bundle may stand in for it
    with pytest.raises(Refused, match="No style"):
        await ws.handle(req("open", str(uuid.uuid4()), style=gone, helm=HELM))


def _pack_zip(path: Path, version: str, top: str = "", link: bool = False) -> None:
    """The built-in pack zipped as a pack of yours named path's stem (its version given), entries under `top`."""
    import zipfile

    real = Path(__file__).parent.parent.parent / "plugins" / "code-styles"
    with zipfile.ZipFile(path, "w") as z:
        for f in sorted(real.rglob("*")):
            rel = f.relative_to(real).as_posix()
            if f.is_dir():
                continue
            data = f.read_bytes()
            if rel == "plugin.json":
                m = json.loads(data)
                data = json.dumps(m | {"name": path.stem, "version": version}).encode()
            z.writestr(top + rel, data)
        if link:
            info = zipfile.ZipInfo(top + "styles/brushtale/evil.js")
            info.external_attr = (0o120777 << 16) | 0
            z.writestr(info, "/etc/passwd")


@pytest.mark.parametrize("top", ["", "mine/"])
async def test_a_zip_pack_of_yours_fills_the_workspace(ws, tmp_path, top):
    """Plan 59 phase 5: a .zip in ~/.helm/plugins (with or without its own top folder) gives its style's files."""
    user = tmp_path / "helm-plugins"
    user.mkdir()
    _pack_zip(user / "mine.zip", "2.0.0", top)
    config.PLUGINS.append(user)
    run = str(uuid.uuid4())
    got = await ws.handle(req("open", run, style={"pack": "mine", "name": "brushtale", "version": "2.0.0"}, helm=HELM))
    names = {f["path"] for f in got["files"]}
    assert {"index.html", "brushtale.js", "GUIDE.md", "fonts/YujiBoku-Regular.ttf", "helm.json"} <= names
    assert not {"thumb.webp", "loop.webp"} & names and not any(n.startswith("styles/") for n in names)


async def test_a_link_in_a_zip_pack_is_refused(ws, tmp_path):
    user = tmp_path / "helm-plugins"
    user.mkdir()
    _pack_zip(user / "mine.zip", "2.0.0", link=True)
    config.PLUGINS.append(user)
    with pytest.raises(Refused, match="Link in the style pack"):
        await ws.handle(
            req("open", str(uuid.uuid4()), style={"pack": "mine", "name": "brushtale", "version": "2.0.0"}, helm=HELM)
        )


async def test_the_built_in_pack_wins_its_own_version(ws, tmp_path):
    """A folder of yours with the built-in's name and version is never read (studio does not use it either)."""
    user = tmp_path / "helm-plugins"
    (user / "code-styles" / "styles" / "cutline").mkdir(parents=True)
    real = json.loads((Path(__file__).parent.parent.parent / "plugins/code-styles/plugin.json").read_text())
    (user / "code-styles" / "plugin.json").write_text(json.dumps(real))
    (user / "code-styles" / "styles" / "cutline" / "GUIDE.md").write_text("not the built-in guide")
    config.PLUGINS.append(user)
    run = str(uuid.uuid4())
    await open_run(ws, run)
    assert (await ws.handle(req("read", run, path="GUIDE.md")))["text"].startswith("# Cutline")


async def test_a_3d_style_gets_three_js(ws, tmp_path, monkeypatch):
    three = tmp_path / "three.module.min.js"
    three.write_text("export const REVISION = '187';")
    monkeypatch.setattr(config, "THREE", str(three))
    run = str(uuid.uuid4())
    got = await ws.handle(req("open", run, style=STYLE | {"name": "foldstage"}, helm=HELM | {"dim": "3d"}))
    names = {f["path"] for f in got["files"]}
    assert {"lib/three.module.min.js", "foldstage.js", "fonts/Nunito-Bold.ttf"} <= names


BUILT_IN = Path(__file__).parents[2] / "plugins/code-styles"


@pytest.mark.parametrize("st", json.loads((BUILT_IN / "plugin.json").read_text())["styles"], ids=lambda st: st["name"])
async def test_each_built_in_style_opens_with_all_its_files(ws, tmp_path, monkeypatch, st):
    """Every file of every built-in style (fonts, assets) reaches the workspace, the picker's pictures never."""
    three = tmp_path / "three.module.min.js"
    three.write_text("export const REVISION = '187';")
    monkeypatch.setattr(config, "THREE", str(three))
    got = await ws.handle(
        req("open", str(uuid.uuid4()), style=STYLE | {"name": st["name"]}, helm=HELM | {"dim": st["dim"]})
    )
    folder = BUILT_IN / "styles" / st["name"]
    want = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()} - {"thumb.webp", "loop.webp"}
    assert want <= {f["path"] for f in got["files"]}


async def test_a_page_that_fails_at_pack_packs_without_cues(ws, monkeypatch):
    run = str(uuid.uuid4())
    await open_run(ws, run)
    real = agent_client.call

    async def call(op, timeout=30, **args):
        if op == "page":
            raise agent_client.AgentError("events: stopped (wall)")
        return await real(op, timeout, **args)

    monkeypatch.setattr(agent_client, "call", call)
    packed = await ws.handle(req("pack", run, writer=None, style=STYLE, cues=True))
    assert "events" not in json.loads(ws.store.put_keys[packed["manifest_key"]])


async def test_a_shot_without_effects_never_loads_the_page_for_cues(ws, monkeypatch):
    run = str(uuid.uuid4())
    await open_run(ws, run)
    real, pages = agent_client.call, []

    async def call(op, timeout=30, **args):
        if op == "page":
            pages.append(args)
        return await real(op, timeout, **args)

    monkeypatch.setattr(agent_client, "call", call)
    packed = await ws.handle(req("pack", run, writer=None, style=STYLE))
    assert pages == [] and "events" not in json.loads(ws.store.put_keys[packed["manifest_key"]])


MINE = {"pack": "mine", "name": "brushtale", "version": "2.0.0"}


async def test_a_linked_pack_folder_is_skipped_for_its_zip(ws, tmp_path):
    """Studio skips a link in ~/.helm/plugins: mine -> zzz (whose cutline links out) is never read, mine.zip is."""
    user = tmp_path / "helm-plugins"
    (user / "zzz" / "styles").mkdir(parents=True)
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    (secrets / "index.html").write_text("TOP-SECRET")
    real = json.loads((Path(__file__).parent.parent.parent / "plugins/code-styles/plugin.json").read_text())
    (user / "zzz" / "plugin.json").write_text(json.dumps(real | {"name": "mine", "version": "2.0.0"}))
    (user / "zzz" / "styles" / "brushtale").symlink_to(secrets)
    (user / "mine").symlink_to(user / "zzz")
    _pack_zip(user / "mine.zip", "2.0.0")
    config.PLUGINS.append(user)
    run = str(uuid.uuid4())
    await ws.handle(req("open", run, style=MINE, helm=HELM))
    assert "TOP-SECRET" not in (await ws.handle(req("read", run, path="index.html")))["text"]
    (user / "mine.zip").unlink()  # the folder alone: its linked style is refused
    (user / "mine").unlink()
    (user / "zzz").rename(user / "mine")
    with pytest.raises(Refused, match="Link in the style pack"):
        await ws.handle(req("open", str(uuid.uuid4()), style=MINE, helm=HELM))


async def test_a_zip_pack_with_a_huge_plugin_json_or_a_stray_file_is_refused(ws, tmp_path):
    import zipfile

    user = tmp_path / "helm-plugins"
    user.mkdir()
    config.PLUGINS.append(user)
    _pack_zip(user / "mine.zip", "2.0.0")
    with zipfile.ZipFile(user / "mine.zip", "a") as z:
        z.writestr("styles/brushtale/run.sh", "#!/bin/sh")
    with pytest.raises(Refused, match="Not a style pack file"):
        await ws.handle(req("open", str(uuid.uuid4()), style=MINE, helm=HELM))
    with zipfile.ZipFile(user / "big.zip", "w") as z:
        z.writestr("plugin.json", " " * (ops.MANIFEST_MAX + 1))
    assert ops._zip_pack(user / "big.zip") is None
