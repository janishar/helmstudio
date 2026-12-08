"""The code pack drawing real pages (plan 59 phase 1): needs the code env (uv project envs/code: Playwright) and the
pinned headless shell (make code-render); skipped elsewhere. `make test-code` runs it.

Goldens (determinism): a 2D page and a 3D page (raw WebGL2) rendered twice and in two chunk layouts, against the
kept frames in tests/golden/code/ (each frame's mean absolute difference under 1.0 of 255; 3D on Metal in one layout
and the chunk files exact: each chunk is its own x264 stream, so two layouts code a frame differently); a 2D golden
at 4K60 for 2 s. Page escapes: every try of tests/code/escape.html reaches nothing,
with all the locks and with the route rules, the WebRTC script or every launch flag taken away (the others hold).
Caps: an endless render(t), READY never set, an error at load, ArrayBuffers grown before READY (the memory watch). A
resumed attempt draws only the chunk the store lacks. A forged bundle is refused.

Style goldens (plan 59 phase 5): each built-in style's starter page (plugins/code-styles) with sample texts, against
its kept frames (MAD under 1.0); a 3D style twice in one layout gives the same frames (Metal). Free over a clip
(alpha.11 row 20): Under's frames under the title, its last frame held past its end, its sound kept. Its 3D bundles carry
three.js as the workspace packs it: tests/code/lib/three.module.min.js, three 0.187.0's core bundled into one module
(MIT, its licence comment kept), the file code_service's image builds.

`python tests/test_code_render.py` writes the goldens again (look at them first); `--aspects` only the 2.39:1 and 4:5
ones (API 1.138: any even size)."""

import hashlib
import http.server
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("playwright")
pytestmark = pytest.mark.skipif(
    not any((Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH") or Path.home() / ".cache/helmstudio-runner/playwright"))
            .glob("chromium_headless_shell-*/INSTALLATION_COMPLETE")) or sys.platform != "darwin",
    reason="the headless shell (make code-render) on a Mac")  # fmt: skip

import numpy as np
from codeshot import PAGES, RUN, Ctx, bundle, frames, manifest, page, params, put_bundle
from PIL import Image

from core.graph import RunError
from packs.code import code

GOLDEN = Path(__file__).parent / "golden/code"
STYLES = Path(__file__).parents[2] / "plugins/code-styles/styles"
# the built-in styles with sample texts and options (the goldens' bundles)
STYLE_SHOTS = {
    "free": ("2d", {"title": "Harbour Lights", "lines": ["Every night at nine", "the lamps come on"]}, {}),
    "cutline": ("2d", {"title": "North Pier", "credits": ["Story: Ana Ruiz", "Music: Teo Lind"]}, {}),
    "brushtale": ("2d", {"title": "The River Keeper", "narration": ["The river remembers every boat."]}, {}),
    "hand-crank": ("2d", {"title": "The Cake", "cards": ["Not my cake!"]}, {"wear": 0.6}),
    "foldstage": ("3d", {"title": "The Last Lamp", "captions": ["Every night she climbed."]}, {"scheme": "Harbour"}),
    "tabletop": ("3d", {"place": "Porto Lume"}, {"time": "Dusk"}),
    "lampshade": ("2d", {"title": "The Lantern Road", "lines": ["He walked until the hills turned blue."]}, {}),
    "leadlight": ("2d", {"title": "The Lantern Keeper", "chapters": ["I. The first light"]}, {}),
    "gougework": ("2d", {"title": "The Fox and the Well", "lines": ["The fox came down at dusk."]}, {}),
    "blackout": ("3d", {"title": "Night Shift", "lines": ["The rain never stopped that year."]}, {}),
    "facetland": ("3d", {"title": "The Long Road North", "places": ["Ashford Pass"]}, {}),
    "deepfield": ("3d", {"title": "Beyond the Quiet Sun", "lines": ["We left at first light."]}, {}),
    "eightfold": ("2d", {"title": "Sprout Run", "lines": ["Find the lost seeds!"]}, {}),
    "routeworn": ("2d", {"title": "The Salt Road", "stops": ["Port Avel", "Merrow", "Kestle"]}, {}),
    "chalkline": ("2d", {"title": "How Rain Forms", "steps": ["Sun warms the sea", "Vapour rises", "Clouds form"]}, {}),
    "wordbeat": ("2d", {"lines": ["Every *light* we chase", "comes home at night"], "by": "Ana Ruiz"}, {}),
    "vector": ("2d", {"title": "Northfold"}, {"palette": "Night", "colour": "Palette"}),
}
# a style's sample inputs (bundle path → file): Vector draws tests/code/mark.svg, an original test mark
STYLE_INPUTS = {"vector": {"inputs/mark.svg": Path(__file__).parent / "code/mark.svg"}}
SAMPLES = (0, 47, 95)  # the frames kept, at 160x90
# API 1.138, any even size: 2.39:1 and 4:5 goldens, kept at their own shape
ASPECTS = {"2d-239": ({"width": 1920, "height": 804}, (160, 66)), "2d-45": ({"width": 1080, "height": 1350}, (72, 90))}
RUN2 = "3c9a7e21-5d4b-4f6a-8b1c-9e2d7f0a4b36"


@pytest.fixture(autouse=True)
def cache(tmp_path, monkeypatch):
    import config

    monkeypatch.setattr(config, "CACHE", tmp_path)
    monkeypatch.setenv("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache/helmstudio-runner/playwright"))


def shoot(name: str, run_id: str = RUN, workers: int = 2, files=None, m=None, ctx=None, **over) -> tuple[Path, Ctx]:
    """Render a test page (another attempt of a run with its `ctx`); the joined clip copied out of the run's folder
    (the next render clears it)."""
    files = files or page(name)
    if ctx:  # the same bundle bytes (a zip made again has new timestamps: another fingerprint)
        key = f"u/{ctx.owner}/code/{run_id}/bundle.zip"
    else:
        ctx = Ctx(run_id=run_id)
        key = put_bundle(ctx, bundle(files, m or manifest(files, **{k: v for k, v in over.items() if k in ("dim",)})),
                         run_id)  # fmt: skip
    old = code.WORKERS.copy()
    code.WORKERS.update({"2d": workers, "3d": workers})
    try:
        out = code.render(ctx, params(key, **{k: v for k, v in over.items() if k != "dim"}), {})
    finally:
        code.WORKERS.update(old)
    shot = Path(out["video"]["path"])
    keep = shot.parent.parent / f"{run_id}-{workers}-{name}-{len(ctx.events)}.mp4"
    keep.write_bytes(shot.read_bytes())
    return keep, ctx


def mad(a, b) -> float:
    return float(np.abs(a.astype(np.int16) - b.astype(np.int16)).mean())


def golden(name: str) -> list:
    return [np.asarray(Image.open(GOLDEN / f"{name}.{i}.png").convert("RGB")) for i in SAMPLES]


def test_2d_in_two_chunk_layouts_matches_its_golden():
    one, ctx = shoot("2d.html", workers=1)
    two, _ = shoot("2d.html", run_id=RUN2, workers=2)
    a, b = frames(one), frames(two)
    assert len(a) == len(b) == 96
    assert max(mad(x, y) for x, y in zip(a, b, strict=True)) < 1.0  # 2D canvas: within the tolerance
    for got, want in zip((a[i] for i in SAMPLES), golden("2d"), strict=True):
        assert mad(got, want) < 1.0
    last = ctx.events[-1]
    assert last["chunk"]["of"] == 1 and last["step"] == last["of"] == 96
    from core import media  # alpha.11 row 25: limited range yuv420p, and two renders keep an export a stream copy

    fa, fb = media.probe(one)["stream"], media.probe(two)["stream"]  # row 41: untagged, as every model take
    assert fa["pix_fmt"] == "yuv420p" and fa["color"] == {"range": None, "space": None, "primaries": None,
                                                          "transfer": None}  # fmt: skip
    same = ("container", "codec", "profile", "level", "time_base", "color", "extradata_sha256", "sar", "frame_rate")
    assert {k: fa[k] for k in same} == {k: fb[k] for k in same}


def test_3d_is_exact_on_metal_and_matches_its_golden():
    """The same layout twice: the same decoded frames (Metal and x264 are exact); another layout: within the
    tolerance (each chunk is its own x264 stream, so its frames are coded differently)."""
    one, _ = shoot("3d.html", workers=1, dim="3d")
    two, _ = shoot("3d.html", run_id=RUN2, workers=1, dim="3d")
    split, _ = shoot("3d.html", run_id=RUN2, workers=2, dim="3d")
    a, b, c = frames(one, (1280, 720)), frames(two, (1280, 720)), frames(split, (1280, 720))
    assert [hashlib.sha256(f.tobytes()).hexdigest() for f in a] == [hashlib.sha256(f.tobytes()).hexdigest() for f in b]
    assert max(mad(x, y) for x, y in zip(a, c, strict=True)) < 1.0
    for got, want in zip((frames(one)[i] for i in SAMPLES), golden("3d"), strict=True):
        assert mad(got, want) < 1.0


def test_the_same_frames_encode_to_the_same_chunk_files():
    _, first = shoot("3d.html", workers=2, dim="3d")
    _, again = shoot("3d.html", run_id=RUN2, workers=2, dim="3d")
    sha = lambda ctx: [c["sha256"] for c in ctx.events[-1]["chunks_done"]]
    assert len(sha(first)) == 2 and sha(first) == sha(again)


def test_a_resumed_render_draws_only_the_missing_chunk(monkeypatch):
    monkeypatch.setattr(code.chunks.Chunks, "drop", lambda self: None)  # the first attempt's chunks kept
    first, ctx = shoot("2d.html", workers=2)
    prefix = f"u/{ctx.owner}/code/{RUN}/chunks/"
    kept = ctx.store.objects[prefix + "1.mp4"]
    del ctx.store.objects[prefix + "2.mp4"]  # lost: drawn again
    ctx.events.clear()
    again, _ = shoot("2d.html", workers=2, ctx=ctx)
    assert {e["chunk"]["k"] for e in ctx.events if "chunk" in e} == {2}  # chunk 1 never drawn
    assert ctx.store.objects[prefix + "1.mp4"] == kept
    a, b = frames(first), frames(again)
    assert len(b) == 96 and max(mad(x, y) for x, y in zip(a, b, strict=True)) < 1.0


def test_a_2d_golden_at_4k60_for_2_s():
    shot, _ = shoot("2d.html", workers=4, width=3840, height=2160, fps=60, frames=120)
    got = frames(shot)
    assert len(got) == 120
    from core import media

    assert media.probe(shot)["stream"]["width"] == 3840
    for i, want in zip((0, 59, 119), golden("2d-4k60"), strict=True):
        assert mad(got[i], want) < 1.0


@pytest.mark.parametrize("name", ASPECTS)
def test_any_even_size_matches_its_golden(name):
    """API 1.138: a code shot at any even size renders at that size (2.39:1 and 4:5 against their goldens)."""
    over, size = ASPECTS[name]
    shot, _ = shoot("2d.html", workers=2, **over)
    from core import media

    stream = media.probe(shot)["stream"]
    assert (stream["width"], stream["height"]) == (over["width"], over["height"])
    got = frames(shot, size)
    for i, want in zip(SAMPLES, golden(name), strict=True):
        assert mad(got[i], want) < 1.0


class Listener:
    """HTTP and UDP on one port of 127.0.0.1, counting what arrives."""

    def __init__(self) -> None:
        self.hits: list[str] = []
        hits = self.hits

        class H(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                hits.append("http " + self.path)
                self.send_response(200)
                self.end_headers()

            do_POST = do_GET

            def log_message(self, *a):
                pass

        self.http = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.port = self.http.server_address[1]
        self.udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.udp.bind(("127.0.0.1", self.port))
        self.udp.settimeout(0.2)
        self.stop = False
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        threading.Thread(target=self._udp, daemon=True).start()

    def _udp(self):
        while not self.stop:
            try:
                self.udp.recvfrom(2048)
                self.hits.append("udp")
            except OSError:
                continue

    def close(self):
        self.stop = True
        self.http.shutdown()
        self.udp.close()


@pytest.mark.parametrize("without", ["", "route", "rtc", "flags"])
def test_page_escapes_reach_nothing(monkeypatch, without):
    """All locks; the route rules taken away (the dead proxy, DNS to nothing and the WebRTC flag still hold); the
    WebRTC init script taken away (the route rules and the flag still hold); every launch flag taken away (the route
    rules and the WebRTC script still hold)."""
    if without == "flags":
        monkeypatch.setattr(code, "FLAGS", [])
    if without == "route":

        async def serve(self, route):  # every request allowed through: only the flags are left
            if route.request.url.startswith(code.ORIGIN):
                return await Draw_serve(self, route)
            return await route.continue_()

        Draw_serve = code.Draw.serve
        monkeypatch.setattr(code.Draw, "serve", serve)
    if without == "rtc":
        monkeypatch.setattr(code, "NO_RTC", "")
    lis = Listener()
    try:
        files = page("escape.html")
        shoot("escape.html", files=files, m=manifest(files, options={"port": lis.port}), frames=48)
    finally:
        lis.close()
    assert lis.hits == []


def caps(name: str, monkeypatch, match: str, **over):
    monkeypatch.setattr(code, "READY_S", 3)
    monkeypatch.setattr(code, "FRAME_S", 2)
    with pytest.raises(RunError, match=match):
        shoot(name, **over)


def test_an_endless_render_is_stopped(monkeypatch):
    caps("loop.html", monkeypatch, "Too slow: 2 s on one frame")


def test_a_page_never_ready_is_stopped(monkeypatch):
    caps("notready.html", monkeypatch, "Page not ready in 3 s")


def test_a_page_error_at_load_is_the_runs_error(monkeypatch):
    caps("error.html", monkeypatch, "Page error: .*boom at load")


def test_a_memory_bomb_in_setup_is_stopped_before_ready(monkeypatch):
    """ArrayBuffers (outside the 4 GB JS heap flag) grown before READY: the watch fails the run well inside READY_S."""
    monkeypatch.setattr(code, "MEMORY", {"2d": (1.0, 0.0), "3d": (1.0, 0.0)})  # one worker: a 2.2 GB limit
    monkeypatch.setattr(code, "READY_S", 45)
    start = time.monotonic()
    with pytest.raises(RunError, match=r"Too much memory: over 2.2 GB"):
        shoot("bomb.html", workers=1)
    assert time.monotonic() - start < 40


def test_a_normal_page_stays_under_that_limit(monkeypatch):
    monkeypatch.setattr(code, "MEMORY", {"2d": (1.0, 0.0), "3d": (1.0, 0.0)})
    shoot("2d.html", workers=1)


def style_bundle(name: str) -> tuple[dict, dict]:
    """A built-in style's starter as the workspace packs it (no guide, thumb or loop; three.js for 3D) and its manifest."""
    dim, texts, options = STYLE_SHOTS[name]
    folder = STYLES / name
    files = {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*"))
             if p.is_file() and p.name not in ("GUIDE.md", "thumb.webp", "loop.webp")}  # fmt: skip
    if dim == "3d":
        files["lib/three.module.min.js"] = (PAGES / "lib/three.module.min.js").read_bytes()
    ins = STYLE_INPUTS.get(name, {})
    files |= {p: f.read_bytes() for p, f in ins.items()}
    m = manifest(files, dim=dim, texts=texts, options=options,
                 style={"pack": "code-styles", "name": name, "version": "1.1.0"},
                 inputs=[{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": p, "kind": "image"} for p in ins])  # fmt: skip
    return files, m


@pytest.mark.parametrize("name", list(STYLE_SHOTS))
def test_each_built_in_style_matches_its_golden(name):
    files, m = style_bundle(name)
    one, ctx = shoot(name, workers=1, files=files, m=m)
    got = frames(one)
    assert len(got) == 96 and not any("error" in str(e).lower() for e in ctx.events)
    for i, want in zip(SAMPLES, golden(f"style-{name}"), strict=True):
        assert mad(got[i], want) < 1.0
    if m["dim"] == "3d":  # Metal: the same layout again gives the same frames
        two, _ = shoot(name, run_id=RUN2, workers=1, files=files, m=m)
        assert [hashlib.sha256(f.tobytes()).hexdigest() for f in frames(one, (1280, 720))] == [
            hashlib.sha256(f.tobytes()).hexdigest() for f in frames(two, (1280, 720))
        ]


LONG = {"title": "The Keeper's Light at the Edge of the World", "narration": ["Every night, a boat came home."]}


def test_brushtale_fits_a_long_vertical_title_above_its_narration():
    """alpha.11 row 34: a long title is set in columns that end above the narration's band, never into it."""
    files, m = style_bundle("brushtale")
    one, _ = shoot("brushtale", workers=1, files=files, m=m | {"texts": LONG})
    got = frames(one, (1280, 720))
    for i, want in zip(SAMPLES, golden("style-brushtale-long"), strict=True):
        assert mad(np.asarray(Image.fromarray(got[i]).resize((160, 90), Image.BOX)), want) < 1.0
    title = got[95][72:597, 64:243].min(axis=2)  # the title's columns, written in by the last frame
    band = got[95][605:684, 64:243].min(axis=2)  # the narration's band (its cap line, less the margin, to its foot)
    assert (title < 80).sum() > 2000 and (band < 80).sum() == 0  # dense ink in the columns, none in the band


def free_under(run_id: str = RUN) -> tuple[Path, Ctx]:
    """Free with Under (alpha.11 row 20): a 3 s clip with a tone under a 4 s shot (the starter holds its last frame),
    its title as a lower third; the clip is a store key under the run's folder, as studio copies it."""
    import subprocess

    import config
    from core import media

    files, m = style_bundle("free")
    ctx = Ctx(run_id=run_id)
    clip = Path(config.CACHE) / "under.mp4"
    subprocess.run([media.FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30", "-f",
                    "lavfi", "-i", "sine=f=440:d=3", "-t", "3", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-threads",
                    "1", "-c:a", "aac", str(clip)], check=True)  # fmt: skip
    key = f"u/{ctx.owner}/code/{run_id}/in/under.mp4"
    ctx._call(ctx.store.put(key, clip.read_bytes(), "video/mp4"))
    m = m | {"texts": {"title": "Pier 4, 6 am"},
             "inputs": [{"take_id": "1b4e28ba-2fa1-41d2-883f-0016d3cca427", "path": "inputs/under", "kind": "video",
                         "key": key}]}  # fmt: skip
    put_bundle(ctx, bundle(files, m), run_id)
    return shoot("free-under", run_id=run_id, workers=1, files=files, m=m, ctx=ctx)


def test_free_over_a_clip_matches_its_golden_and_keeps_its_sound():
    from core import media

    shot, ctx = free_under()
    got = frames(shot)
    assert len(got) == 96 and not any("error" in str(e).lower() for e in ctx.events)
    for i, want in zip(SAMPLES, golden("style-free-under"), strict=True):
        assert mad(got[i], want) < 1.0
    assert mad(got[80], got[95]) < 1.0  # past the clip's 3 s: its last frame held, the title still
    assert media.probe(shot)["audio"] is not None  # the clip's own sound


def test_a_bundle_whose_file_changed_is_refused():
    files = page("2d.html")
    m = manifest(files)
    m["files"][0]["sha256"] = "0" * 64
    ctx = Ctx()
    key = put_bundle(ctx, bundle(files, m))
    with pytest.raises(RunError, match="Bundle changed"):
        code.render(ctx, params(key), {})


def write_loop(shot: Path, out: Path) -> None:
    """A style's loop.webp (alpha.11 row 18, the picker's): its golden render's first 3 s at 12 fps, 480 × 270,
    an animated WebP that loops."""
    got = frames(shot, (480, 270))[: 3 * 24 : 2]
    pics = [Image.fromarray(f) for f in got]
    pics[0].save(out, save_all=True, append_images=pics[1:], duration=1000 // 12, loop=0, quality=60, method=6)


if __name__ == "__main__":  # write the goldens again; --loops: only the styles' loop.webp; names: only those styles
    import tempfile

    import config

    config.CACHE = Path(tempfile.mkdtemp())
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache/helmstudio-runner/playwright"))
    named = [a for a in sys.argv[1:] if a in STYLE_SHOTS]
    only = named or list(STYLE_SHOTS)
    if "--loops" in sys.argv:
        for name in only:
            files, m = style_bundle(name)
            shot, _ = shoot(name, workers=1, files=files, m=m)
            write_loop(shot, STYLES / name / "loop.webp")
            print("loop", name, (STYLES / name / "loop.webp").stat().st_size)
        sys.exit()
    GOLDEN.mkdir(parents=True, exist_ok=True)
    shots = (
        ()
        if named
        else (
            ("2d", "2d.html", {}, SAMPLES),
            ("3d", "3d.html", {"dim": "3d"}, SAMPLES),
            ("2d-4k60", "2d.html", {"width": 3840, "height": 2160, "fps": 60, "frames": 120}, (0, 59, 119)),
            *((n, "2d.html", o, SAMPLES) for n, (o, _) in ASPECTS.items()),
        )
    )
    if "--aspects" in sys.argv:  # only the any-even-size goldens (API 1.138)
        shots = shots[3:]
    for name, page_name, over, picks in shots:
        shot, _ = shoot(page_name, workers=1, **over)
        got = frames(shot, ASPECTS[name][1] if name in ASPECTS else (160, 90))
        for j, i in enumerate(picks):
            Image.fromarray(got[i]).save(GOLDEN / f"{name}.{SAMPLES[j]}.png")
        print(name, json.dumps([hashlib.sha256(got[i].tobytes()).hexdigest()[:12] for i in picks]))
    if "--aspects" in sys.argv:
        sys.exit()
    for name in only:
        files, m = style_bundle(name)
        shot, _ = shoot(name, workers=1, files=files, m=m)
        got = frames(shot)
        for i in SAMPLES:
            Image.fromarray(got[i]).save(GOLDEN / f"style-{name}.{i}.png")
        print("style", name)
    files, m = style_bundle("brushtale")
    shot, _ = shoot("brushtale", workers=1, files=files, m=m | {"texts": LONG})
    got = frames(shot, (1280, 720))
    for i in SAMPLES:
        Image.fromarray(got[i]).resize((160, 90), Image.BOX).save(GOLDEN / f"style-brushtale-long.{i}.png")
    print("style brushtale-long")
    shot, _ = free_under()
    got = frames(shot)
    for i in SAMPLES:
        Image.fromarray(got[i]).save(GOLDEN / f"style-free-under.{i}.png")
    print("style free-under")
