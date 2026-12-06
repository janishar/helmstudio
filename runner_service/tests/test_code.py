"""Code shots, the render path without a browser (plan 59 phase 1; contracts/README.md "Code shots"): the code pack's
registry values equal the canonical fixtures; the chunk plan, the worker count and the time plan follow phase 0's
numbers; a bundle key outside the owner's prefix, a broken or changed bundle and a video input not under the owner's
code folder are refused before anything is drawn; a video input's frames are cut at the shot's fps (plan 59 phase 2); the fake echo/code draws two chunks through the real chunk store (core.chunks), reports chunk
progress on the contract, resumes after a failed chunk with only the missing one and draws a changed chunk again,
deletes the stored chunks once joined, refuses to fill the disk, muxes the music (looped when short) and the effects
at the page's cues (plan 59 phase 6); chunks stored from many threads
keep a whole index; an `options` value is a flat map; a clip on disk reaches the output node as a file.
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
        (1450, 24, 1, [725, 725]),  # split evenly: no 10-frame tail
        (97, 24, 2, [48, 49]),  # nor a 1-frame one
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


def crc_broken() -> bytes:
    """A bundle whose page fails its CRC when read (the sizes and the manifest still match)."""
    data = bundle(PAGE)
    i = data.index(PAGE["index.html"])
    return data[:i] + b"X" + data[i + 1 :]


@pytest.mark.parametrize(
    ("data", "why"),
    [
        (b"not a zip", "Bundle broken: not a zip"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), ("../escape.js", b"x")]), "Bundle broken"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), ("/etc/x", b"x")]), "Bundle broken"),
        (zip_with([("manifest.json", json.dumps(manifest(PAGE)).encode()), (link("index.html"), b"/etc/hosts")]),
         "Bundle broken"),
        (bundle(PAGE, manifest(PAGE, fps=50)), "Bundle broken: fps"),
        (bundle(PAGE, manifest(PAGE, width=1921, height=1080)), "Bundle broken"),
        (bundle(PAGE, manifest(PAGE, width=3840, height=3840)), "Bundle broken: 3840 × 3840 is over 3840 × 2160 pixels"),
        (bundle({"index.html": b"changed"}, manifest(PAGE)), "Bundle changed"),
        (bundle(PAGE, extra={"more.js": b"x"}), "Bundle changed"),
        (zip_with([("index.html", PAGE["index.html"])]), "Bundle broken: no manifest"),
        (bundle(PAGE, manifest(PAGE, inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "in/v",
                                              "kind": "video", "key": f"u/{OTHER}/code/x/in/v.mp4"}])),
         "Bundle broken: video input in/v"),
        (bundle(PAGE, manifest(PAGE, inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "index.html",
                                              "kind": "video", "key": f"u/{OWNER}/code/x/in/v.mp4"}])),
         "Bundle broken: video input index.html"),
        (crc_broken(), "Bundle broken: BadZipFile"),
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
    assert [k for k in ctx.store.objects if k.startswith(prefix)] == []  # deleted once joined: the take is the copy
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


def test_a_fail_once_file_fails_one_attempt_then_goes(monkeypatch, tmp_path):
    # plan 59 phase 4: a contract test fails a code shot's render once, then retries it
    monkeypatch.setattr(fake, "FAIL_ONCE", tmp_path)
    (tmp_path / RUN).write_text("2")
    ctx = Ctx()
    with pytest.raises(RunError, match="Chunk 2 failed: made to fail"):
        echo(ctx)
    assert not (tmp_path / RUN).exists()
    assert echo(ctx)["video"]["frames"] == 96


def test_a_changed_stored_chunk_is_drawn_again(monkeypatch):
    ctx = Ctx()
    with pytest.raises(RunError):
        echo(ctx, fail_chunk=2)  # chunk 1 stored
    key = f"u/{OWNER}/code/{RUN}/chunks/1.mp4"
    ctx.store.objects[key] = (b"not the chunk", "video/mp4")
    drawn = []
    real = subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: (drawn.append(cmd), real(cmd, **kw))[1])
    assert echo(ctx)["video"]["frames"] == 96
    assert sum(1 for c in drawn if "lavfi" in c) == 2  # both: the changed one and the one never stored


def test_another_layout_draws_every_chunk_again(monkeypatch):
    ctx = Ctx()
    with pytest.raises(RunError):
        echo(ctx, fail_chunk=2)  # chunk 1 stored for 96 frames
    drawn = []
    real = subprocess.run
    monkeypatch.setattr(subprocess, "run", lambda cmd, **kw: (drawn.append(cmd), real(cmd, **kw))[1])
    echo(ctx, frames=120)  # a new length: another fingerprint
    assert sum(1 for c in drawn if "lavfi" in c) == 2


def test_chunks_stay_when_the_store_may_not_delete(monkeypatch):
    ctx = Ctx()

    async def denied(keys):
        raise OSError("AccessDenied")

    monkeypatch.setattr(ctx.store, "delete", denied)
    assert echo(ctx)["video"]["frames"] == 96  # the shot is not failed for it
    assert f"u/{OWNER}/code/{RUN}/chunks/index.json" in ctx.store.objects


def test_a_full_disk_fails_the_join_before_writing(monkeypatch):
    monkeypatch.setattr(chunks, "SPARE", 1 << 50)  # a petabyte kept spare: no disk has room
    with pytest.raises(RunError, match="Disk full"):
        echo(Ctx())


def test_chunks_stored_from_many_threads_keep_a_whole_index(tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    ctx = Ctx()
    ch = chunks.Chunks(ctx, [range(2 * i, 2 * i + 2) for i in range(16)], 24, "f", tmp_path)
    media.ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=64x64:r=24", "-frames:v", "2", *chunks.x264(24, 64, 64),
                  str(tmp_path / "one.mp4")])  # fmt: skip
    for k in range(1, 17):
        ch.file(k).write_bytes((tmp_path / "one.mp4").read_bytes())
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(ch.store, range(1, 17)))
    index = json.loads(ctx.store.objects[f"u/{OWNER}/code/{RUN}/chunks/index.json"][0])
    assert [d["k"] for d in index["done"]] == list(range(1, 17))
    assert ch.frames_done() == 32


def test_drop_deletes_an_earlier_attempts_higher_chunks(tmp_path):
    ctx = Ctx()
    prefix = f"u/{OWNER}/code/{RUN}/chunks/"
    for name in ["1.mp4", "2.mp4", "3.mp4", f"{chunks.MAX_CHUNKS}.mp4", "index.json"]:  # 3 and 64: an earlier layout
        ctx.store.objects[prefix + name] = (b"x", "video/mp4")
    ctx.store.objects[f"u/{OWNER}/code/{RUN}/bundle.zip"] = (b"z", "application/zip")
    ch = chunks.Chunks(ctx, [range(2), range(2, 4)], 24, "f", tmp_path)
    ch.done = {1: {}, 2: {}}
    ch.drop()
    assert list(ctx.store.objects) == [f"u/{OWNER}/code/{RUN}/bundle.zip"]


def test_stop_ends_the_render():
    ctx = Ctx()
    ctx.cancel = True
    with pytest.raises(graph.Cancelled):
        echo(ctx)


def tone(seconds: float, tmp: Path) -> bytes:
    out = tmp / "tone.wav"
    media.ffmpeg(["-f", "lavfi", "-i", f"sine=f=440:d={seconds}", str(out)])
    return out.read_bytes()


def pcm(path: Path):
    """A file's sound as float32 stereo at 48 kHz (numpy: the tests only)."""
    import numpy as np

    r = subprocess.run([media.FFMPEG or "ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar",
                        "48000", "-"], capture_output=True, check=True)  # fmt: skip
    return np.frombuffer(r.stdout, dtype=np.float32).reshape(-1, 2)


def rms(a, t0: float, t1: float) -> float:
    import numpy as np

    part = a[int(t0 * 48000) : int(t1 * 48000)]
    return float(np.sqrt((part**2).mean())) if len(part) else 0.0


@pytest.mark.parametrize("seconds", [2.0, 9.0])
def test_the_music_is_looped_or_cut_to_the_length(seconds, tmp_path):
    """Plan 59 phase 6: music shorter than the shot loops (it was silence after it), longer is cut."""
    ctx = Ctx()
    music = [{"audio": {"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "data": tone(seconds, tmp_path)}}]
    v = echo(ctx, music=music)["video"]
    info = media.probe(Path(v["path"]))
    assert v["has_audio"] and v["frames"] == 96 and abs(info["seconds"] - 4.0) < 0.1
    a = pcm(Path(v["path"]))
    assert rms(a, 2.2, 2.8) > 0.02  # past a 2 s tone: its loop


def test_cut_music_fades_over_its_last_one_and_a_half_seconds(tmp_path):
    """Live test 2026-12-07: studio asks for music longer than the shot; it plays at full level until 1.5 s before the
    end, then fades out (it was 1 s)."""
    clip = echo(Ctx())["video"]
    a = pcm(chunks.mux(Path(clip["path"]), tone(9.0, tmp_path), 4.0, tmp_path))
    full = rms(a, 1.0, 2.0)
    assert full > 0.02 and abs(rms(a, 2.0, 2.45) - full) < 0.005  # full until the fade
    assert rms(a, 2.8, 3.0) < 0.85 * full and rms(a, 3.9, 4.0) < 0.1 * full  # fading from 2.5 s


def test_effects_land_on_their_cues_once_each(tmp_path):
    """Each effect at its cues, at half level; a cue under 0.12 s after the last of its type skipped (never stacked);
    a cue past the end left out; nothing between cues; silence under them without music."""
    clip = echo(Ctx())["video"]
    fx = tone(0.5, tmp_path)  # lavfi sine: peak 1/8
    a = pcm(chunks.mux(Path(clip["path"]), None, 4.0, tmp_path, [(fx, [1.0, 1.05, 3.0, 9.0])]))
    assert abs(len(a) / 48000 - 4.0) < 0.05
    assert rms(a, 1.05, 1.4) > 0.02 and rms(a, 3.05, 3.4) > 0.02
    assert rms(a, 0.1, 0.9) < 0.002 and rms(a, 1.7, 2.9) < 0.002
    assert abs(a).max() <= 0.0625 * 1.15  # one clip at half its level: the second cue was not added on top
    assert chunks.cue_times([3.0, 1.0, 1.05, 9.0, -1], 4.0) == [1.0, 3.0]
    assert chunks.cue_effects([{"audio": {"data": b"x"}, "type": "hit"}, {"audio": {"data": b"y"}, "type": "seal"}],
                              [{"t": 1, "type": "hit"}, {"t": 2, "type": "brush"}], 2.0) == [(b"x", [2.0])]  # fmt: skip


def test_music_and_effects_mix_under_the_picture(tmp_path):
    clip = echo(Ctx())["video"]
    shot = chunks.mux(Path(clip["path"]), tone(4.0, tmp_path), 4.0, tmp_path, [(tone(0.3, tmp_path), [2.0])])
    a = pcm(shot)
    assert media.probe(shot)["audio"] is not None and rms(a, 2.0, 2.3) > rms(a, 1.0, 1.3) > 0.02


def test_an_unreadable_music_or_effect_take_is_left_out(tmp_path):
    """A take the render can't read leaves its part out (the plan: never the shot's failure); the rest still mixes."""
    clip = echo(Ctx())["video"]
    shot = chunks.mux(Path(clip["path"]), b"not audio", 4.0, tmp_path, [(b"junk", [1.0]), (tone(0.3, tmp_path), [2.0])])
    a = pcm(shot)
    assert rms(a, 2.0, 2.3) > 0.02 and rms(a, 0.2, 0.8) < 0.002 and rms(a, 1.0, 1.3) < 0.002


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


def test_a_video_inputs_frames_are_cut_at_the_shots_fps(tmp_path):
    ctx = Ctx()
    clip = tmp_path / "clip.mp4"
    subprocess.run([media.FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30", "-t", "3",
                    "-pix_fmt", "yuv420p", str(clip)], check=True)  # fmt: skip
    key = f"u/{OWNER}/code/{RUN}/in/clip.mp4"
    ctx._call(ctx.store.put(key, clip.read_bytes(), "video/mp4"))
    m = manifest(PAGE, inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "inputs/clip", "kind": "video",
                                "key": key}])  # fmt: skip
    site = tmp_path / "site"
    code.cut_frames(ctx, m, site, tmp_path, 320, 180, 24, 2.0)
    got = sorted(int(p.stem) for p in (site / "inputs/clip").glob("*.jpg"))
    assert got == list(range(48))  # 2 s at 24 fps, from 0
    assert subprocess.run([media.FFPROBE, "-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0",
                           str(site / "inputs/clip/0.jpg")], check=True, capture_output=True, text=True).stdout.strip() == "320"  # fmt: skip
    assert not (tmp_path / "in-clip").exists()
    assert code.input_name("inputs/logo.png") == "logo" and code.input_name("inputs/clip") == "clip"


def test_a_missing_video_input_fails_the_run(tmp_path):
    m = manifest(PAGE, inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "inputs/clip", "kind": "video",
                                "key": f"u/{OWNER}/code/{RUN}/in/gone.mp4"}])  # fmt: skip
    with pytest.raises(RunError, match="No video input at its key"):
        code.cut_frames(Ctx(), m, tmp_path / "site", tmp_path, 320, 180, 24, 2.0)


def clip_with_tone(tmp: Path, seconds: float, freq: int = 440) -> Path:
    """A small clip with a sine on its sound (the Under clip of a Free shot, alpha.11 row 20)."""
    out = tmp / f"under-{freq}.mp4"
    subprocess.run([media.FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f",
                    "lavfi", "-i", f"sine=f={freq}:d={seconds}", "-t", f"{seconds}", "-pix_fmt", "yuv420p", "-c:a",
                    "aac", str(out)], check=True)  # fmt: skip
    return out


def test_a_video_inputs_own_sound_is_kept_and_the_silent_one_dropped(tmp_path):
    """Only `under`'s sound comes back on disk (the shot's own sound); another video input, with sound or without, is
    deleted (a pack's background clip stays silent)."""
    ctx = Ctx()
    loud, quiet, other = clip_with_tone(tmp_path, 2.0), tmp_path / "quiet.mp4", clip_with_tone(tmp_path, 2.0, 660)
    subprocess.run([media.FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-t", "2",
                    "-pix_fmt", "yuv420p", str(quiet)], check=True)  # fmt: skip
    ins = []
    for name, f in (("bg", other), ("a", quiet), ("under", loud)):
        key = f"u/{OWNER}/code/{RUN}/in/{name}.mp4"
        ctx._call(ctx.store.put(key, f.read_bytes(), "video/mp4"))
        ins.append(
            {"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": f"inputs/{name}", "kind": "video", "key": key}
        )
    bed = code.cut_frames(ctx, manifest(PAGE, inputs=ins), tmp_path / "site", tmp_path, 320, 180, 24, 2.0)
    assert bed == tmp_path / "in-under" and bed.is_file()
    assert not (tmp_path / "in-a").exists() and not (tmp_path / "in-bg").exists()


def test_the_bed_plays_under_with_the_music_at_half_over_it(tmp_path):
    """No music: the bed alone, padded with silence past its end. With music: both heard, the music at half."""
    clip = Path(echo(Ctx())["video"]["path"])  # 4 s, silent
    bed = clip_with_tone(tmp_path, 2.0, 880)
    a = pcm(chunks.mux(clip, None, 4.0, tmp_path, [], bed))
    assert abs(len(a) / 48000 - 4.0) < 0.05 and rms(a, 0.3, 1.7) > 0.05 and rms(a, 2.3, 3.8) < 0.002
    long = pcm(chunks.mux(clip, None, 4.0, tmp_path, [], clip_with_tone(tmp_path, 6.0)))  # longer: cut to the shot
    assert abs(len(long) / 48000 - 4.0) < 0.05 and rms(long, 2.3, 3.8) > 0.05
    both = pcm(chunks.mux(clip, tone(4.0, tmp_path), 4.0, tmp_path, [], bed))
    alone = pcm(chunks.mux(clip, tone(4.0, tmp_path), 4.0, tmp_path, []))
    assert rms(both, 0.3, 1.7) > rms(both, 2.3, 3.8) > 0.02  # the bed's tone over the half music
    assert abs(rms(both, 2.3, 3.8) - rms(alone, 2.3, 3.8) * 0.5) < 0.01  # music at half under a bed
    assert bed.is_file()  # mux leaves the bed; the render deletes it


def test_echo_code_makes_every_frame_of_an_odd_length():
    """73 frames in two chunks (37 and 36): every frame there (a free shot over a 73-frame echo clip)."""
    v = echo(Ctx(), frames=73)["video"]
    assert v["frames"] == 73


def test_any_even_size_up_to_4k_pixels():
    """API 1.138: the runner's backstop for a code shot's size (the params' rules are studio's)."""
    assert (
        code.size_error(1920, 804) is None
        and code.size_error(1080, 1350) is None
        and code.size_error(320, 3840) is None
    )
    assert code.size_error(1921, 1080) == "1921 × 1080: even sides, 320 to 3840"
    assert code.size_error(318, 720) == "318 × 720: even sides, 320 to 3840"
    assert code.size_error(3840, 3840) == "3840 × 3840 is over 3840 × 2160 pixels"


# what the export plan compares before a stream copy (contracts/README.md "Timeline: export plan")
COPY_FACTS = ("container", "codec", "pix_fmt", "width", "height", "sar", "field_order", "frame_rate", "profile", "level",
              "time_base", "color", "extradata_sha256")  # fmt: skip
UNTAGGED = {"range": None, "space": None, "primaries": None, "transfer": None}


def test_code_chunks_have_a_model_takes_copy_facts(tmp_path):
    """alpha.11 row 25: a page's JPEG screenshots came out yuvj420p (full range), so an export of code takes always
    re-encoded (pixel_format). Row 41: code and model takes still re-encoded together (colour: code tagged BT.709, every
    model take untagged; parameter_sets: other x264 settings). Two renders of one style, and the ltx pack's encode of
    the same pictures (its decode's ffmpeg arguments, the dev takes' facts): every fact the export plan compares."""
    from PIL import Image, ImageDraw

    facts = []
    for n, colour in enumerate(("#1d2b53", "#ff004d")):
        frames, rgb = io.BytesIO(), b""
        for i in range(12):
            im = Image.new("RGB", (320, 180), colour)
            ImageDraw.Draw(im).rectangle((i * 20, 40, i * 20 + 60, 120), fill="#fff1e8")
            im.save(frames, "JPEG", quality=90)
            rgb += im.tobytes()
        out = tmp_path / f"r{n}.mp4"
        subprocess.run(chunks.jpeg_encoder(24, 320, 180, out), input=frames.getvalue(), check=True)
        facts.append(media.probe(out)["stream"])
    ltx = tmp_path / "ltx.mp4"  # packs/ltx torch.py decode (the vendored MLX VAE's build_ffmpeg_command)
    subprocess.run([media.FFMPEG, "-v", "error", "-y", "-f", "rawvideo", "-vcodec", "rawvideo", "-s", "320x180",
                    "-pix_fmt", "rgb24", "-r", "24", "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18",
                    str(ltx)], input=rgb, check=True)  # fmt: skip
    a, b, model = facts[0], facts[1], media.probe(ltx)["stream"]
    assert (a["pix_fmt"], a["sar"], a["field_order"], a["frame_rate"]) == ("yuv420p", None, "progressive", "24/1")
    assert a["color"] == UNTAGGED
    assert {k: a[k] for k in COPY_FACTS} == {k: b[k] for k in COPY_FACTS} == {k: model[k] for k in COPY_FACTS}
    px = subprocess.run([media.FFMPEG, "-v", "error", "-i", str(tmp_path / "r1.mp4"), "-frames:v", "1", "-f", "rawvideo",
                         "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout  # fmt: skip
    assert all(abs(x - y) <= 3 for x, y in zip(px[:3], (0xFF, 0x00, 0x4D), strict=True))  # the page's colour back
