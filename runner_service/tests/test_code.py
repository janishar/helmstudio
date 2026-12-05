"""Code shots, the render path without a browser (plan 59 phase 1; contracts/README.md "Code shots"): the code pack's
registry values equal the canonical fixtures; the chunk plan, the worker count and the time plan follow phase 0's
numbers; a bundle key outside the owner's prefix, a broken or changed bundle and a video input are refused before
anything is drawn; the fake echo/code draws two chunks through the real chunk store (core.chunks), reports chunk
progress on the contract, resumes after a failed chunk with only the missing one and draws a changed chunk again,
muxes the music; an `options` value is a flat map; a clip on disk reaches the output node as a file.
test_code_render.py draws real pages (the code env)."""

import io
import json
import subprocess
import zipfile
from pathlib import Path

import pytest
from codeshot import OTHER, OWNER, RUN, Ctx, bundle, manifest, params, put_bundle
from conftest import CONTRACTS

from core import chunks, graph, media, registry
from core.graph import RunError
from packs.code import code
from packs.echo import fake

FIXTURES = CONTRACTS / "fixtures/registry"


@pytest.fixture(autouse=True)
def cache(tmp_path, monkeypatch):
    import config

    monkeypatch.setattr(config, "CACHE", tmp_path)


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"code.{key}.valid.json").read_text())


def test_nodes_workflows_and_models_match_the_fixtures():
    values = registry.build("code")[0]
    assert values["nodes"]["nodes"] == fixture("nodes")["nodes"]
    assert values["workflows"]["workflows"] == fixture("workflows")["workflows"]
    assert values["models"]["models"] == fixture("models")["models"]


def test_the_echo_code_node_has_the_render_nodes_params_and_phases():
    fake_nodes = {n["kind"]: n for n in registry.build("fake")[0]["nodes"]["nodes"]}
    (render,) = fixture("nodes")["nodes"][:1]
    echo = fake_nodes["echo/code"]
    strip = lambda ps: [{k: v for k, v in p.items() if k not in ("default", "help")} for p in ps]
    assert strip(echo["params"][:-1]) == strip(render["params"]) and echo["params"][-1]["name"] == "fail_chunk"
    assert echo["phases"] == render["phases"]


@pytest.mark.parametrize(
    ("frames", "fps", "workers", "sizes"),
    [
        (28800, 24, 8, [720] * 40),  # 20 min at 24 fps: 30 s chunks
        (72000, 60, 8, [1800] * 40),  # 20 min at 60 fps
        (96, 24, 8, [48, 48]),  # 4 s: 2 s chunks (the floor), so two
        (240, 24, 8, [48] * 5),  # 10 s on 8 workers: 2 s each
        (1440, 24, 6, [240] * 6),  # 60 s on 6 workers: 10 s each
        (100, 25, 2, [50, 50]),
        (73, 24, 1, [73]),  # one worker: the whole shot, under 30 s
        (1450, 24, 1, [720, 720, 10]),  # the last one takes the rest
    ],
)
def test_the_chunk_plan(frames, fps, workers, sizes):
    ranges = chunks.plan(frames, fps, workers)
    assert [len(r) for r in ranges] == sizes
    assert ranges[0].start == 0 and ranges[-1].stop == frames and len(ranges) <= chunks.MAX_CHUNKS


def test_workers_fit_the_budget_and_the_plans_are_phase_0s():
    assert code.workers("2d", 2.07, None) == 8 and code.workers("3d", 2.07, None) == 6
    assert code.peak_gb("2d", 8, 8.29) == pytest.approx(12.18, abs=0.01)  # the plan's 4K60 2D at 8 workers
    assert code.workers("2d", 8.29, 8.0) == 5  # 0.5 + 5 × 1.46 = 7.8 GB
    assert code.workers("2d", 8.29, 0.1) == 1  # never none: the dispatcher already admitted the run
    # 20 min at 1080p24, 8 workers, a light page: about 3 min (phase 0: ~2.6 min measured)
    assert 120 < code.plan_s(28800, 8, 2.07, 0) < 200


@pytest.mark.parametrize(
    ("key", "why"),
    [
        ("", "No bundle"),
        (f"u/{OTHER}/code/{RUN}/bundle.zip", "Bundle not yours"),
        (f"u/{OWNER}/code/{RUN}/../x/bundle.zip", "Bundle not yours"),
        (f"u/{OWNER}/code/{RUN}/bundle.tar", "Bundle not yours"),
        (f"u/{OWNER}/uploads/bundle.zip", "Bundle not yours"),  # the owner's, but not a code folder
    ],
)
def test_a_forged_bundle_key_is_refused_before_anything_is_read(key, why):
    ctx = Ctx()
    with pytest.raises(RunError, match=why):
        code.render(ctx, params(key), {})
    assert ctx.store.reads == []


def zip_with(entries: list[tuple[zipfile.ZipInfo | str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for info, data in entries:
            z.writestr(info, data)
    return buf.getvalue()


def link(name: str) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name)
    info.external_attr = 0o120777 << 16
    return info


PAGE = {"index.html": b"<script>window.DUR=4;window.render=()=>{};window.READY=true</script>"}


@pytest.mark.parametrize(
    ("data", "why"),
    [
        (b"not a zip", "Bundle broken: not a zip"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), ("../escape.js", b"x")]), "Bundle broken"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), ("/etc/x", b"x")]), "Bundle broken"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), (link("index.html"), b"/etc/hosts")]),
         "Bundle broken"),
        (bundle(PAGE, manifest(PAGE, fps=50)), "Bundle broken: fps"),
        (bundle(PAGE, manifest(PAGE, width=1920, height=1920)), "Bundle broken"),
        (bundle({"index.html": b"changed"}, manifest(PAGE)), "Bundle changed"),
        (bundle(PAGE, extra={"more.js": b"x"}), "Bundle changed"),
        (zip_with([("index.html", PAGE["index.html"])]), "Bundle broken: no manifest"),
        (bundle(PAGE, manifest(PAGE, inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "in/v",
                                              "kind": "video", "key": f"u/{OWNER}/code/x/in/v.mp4"}])),
         "video inputs come in a later version"),
    ],
)  # fmt: skip
def test_a_broken_or_changed_bundle_is_refused(data, why, tmp_path):
    ctx = Ctx()
    key = put_bundle(ctx, data)
    with pytest.raises(RunError, match=why):
        code.render(ctx, params(key), {})
    assert not any(tmp_path.rglob("chunks.txt"))  # nothing was drawn


def test_3d_needs_a_gpu_host(monkeypatch):
    monkeypatch.setattr(code, "ANGLE", "swiftshader")
    ctx = Ctx()
    key = put_bundle(ctx, bundle(PAGE, manifest(PAGE, dim="3d")))
    with pytest.raises(RunError, match="3D needs a GPU host"):
        code.render(ctx, params(key), {})


def echo(ctx: Ctx, **over) -> dict:
    p = params("", width=1280, height=720, fps=24, frames=96) | {"fail_chunk": 0} | over
    return fake.code(ctx, p, {})


def test_echo_code_draws_two_chunks_through_the_store_and_reports_them():
    ctx = Ctx()
    v = echo(ctx)["video"]
    assert v["frames"] == 96 and v["fps"] == 24 and v["poster"].size == (1280, 720) and not v["has_audio"]
    assert media.probe(Path(v["path"]))["frames"] == 96
    prefix = f"u/{OWNER}/code/{RUN}/chunks/"
    assert sorted(k for k in ctx.store.objects if k.startswith(prefix)) == [prefix + "1.mp4", prefix + "2.mp4",
                                                                            prefix + "index.json"]  # fmt: skip
    index = json.loads(ctx.store.objects[prefix + "index.json"][0])
    assert [d["k"] for d in index["done"]] == [1, 2]
    last = ctx.events[-1]  # every event passed evt.run.progress (codeshot.Ctx)
    assert last["chunk"] == {"k": 2, "of": 2} and last["step"] == last["of"] == 96
    assert last["phase"] == "render chunk 2/2 · 96/96" and last["phase_id"] == "render"
    assert [c["k"] for c in last["chunks_done"]] == [1, 2]


def test_a_failed_chunk_fails_the_run_and_a_retry_draws_only_the_missing_one(monkeypatch):
    ctx = Ctx()
    with pytest.raises(RunError, match="Chunk 2 failed: made to fail"):
        echo(ctx, fail_chunk=2)
    assert [c["k"] for c in ctx.events[-1]["chunks_done"]] == [1]
    drawn = []
    real = subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: (drawn.append(cmd), real(cmd, **kw))[1])
    v = echo(ctx)["video"]  # the same run's next attempt
    assert sum(1 for c in drawn if "lavfi" in c) == 1  # chunk 2 only
    assert v["frames"] == 96


def test_a_changed_stored_chunk_is_drawn_again(monkeypatch):
    ctx = Ctx()
    echo(ctx)
    key = f"u/{OWNER}/code/{RUN}/chunks/1.mp4"
    ctx.store.objects[key] = (b"not the chunk", "video/mp4")
    drawn = []
    real = subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: (drawn.append(cmd), real(cmd, **kw))[1])
    assert echo(ctx)["video"]["frames"] == 96
    assert sum(1 for c in drawn if "lavfi" in c) == 1
    assert ctx.store.objects[key][0] != b"not the chunk"


def test_another_layout_draws_every_chunk_again():
    ctx = Ctx()
    echo(ctx)
    first = dict(ctx.store.objects)
    echo(ctx, frames=120)  # a new length: another fingerprint
    index = json.loads(ctx.store.objects[f"u/{OWNER}/code/{RUN}/chunks/index.json"][0])
    assert index != json.loads(first[f"u/{OWNER}/code/{RUN}/chunks/index.json"][0])


def test_stop_ends_the_render():
    ctx = Ctx()
    ctx.cancel = True
    with pytest.raises(graph.Cancelled):
        echo(ctx)


def tone(seconds: float, tmp: Path) -> bytes:
    out = tmp / "tone.wav"
    media.ffmpeg(["-f", "lavfi", "-i", f"sine=f=440:d={seconds}", str(out)])
    return out.read_bytes()


@pytest.mark.parametrize("seconds", [2.0, 9.0])
def test_the_music_is_cut_or_padded_to_the_length(seconds, tmp_path):
    ctx = Ctx()
    music = [{"audio": {"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "data": tone(seconds, tmp_path)}}]
    v = echo(ctx, music=music)["video"]
    info = media.probe(Path(v["path"]))
    assert v["has_audio"] and v["frames"] == 96 and abs(info["seconds"] - 4.0) < 0.1


@pytest.mark.parametrize(
    ("value", "ok"),
    [({}, True), ({"palette": "paper", "speed": 1.5, "grain": True}, True), ({"palette": {"x": 1}}, False),
     ({"take_id": "x"}, False), ({"Bad": 1}, False), ([], False), ({f"o{i}": 1 for i in range(13)}, False)],
)  # fmt: skip
def test_an_options_value_is_a_flat_map(value, ok):
    assert (graph._check_param({"type": "options", "default": {}}, value) is None) is ok


def test_a_clip_on_disk_reaches_the_output_as_a_file(tmp_path):
    from PIL import Image

    from core import nodes

    got = {}

    class Out:
        node = "output"

        def output(self, data, **kw):
            got["data"], got["kw"] = data, kw

    clip = tmp_path / "c.mp4"
    clip.write_bytes(b"mp4")
    poster = Image.new("RGB", (64, 36))
    nodes.output(Out(), {}, {"media": {"path": str(clip), "poster": poster, "last": poster, "frames": 2, "fps": 24,
                                       "has_audio": False}})  # fmt: skip
    assert got["data"] == clip and got["kw"]["video"]["frames"] == 2
