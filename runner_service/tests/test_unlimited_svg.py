"""Image to SVG (plan 65, API 1.151, contracts/README.md "Image to SVG"): the unlimited_svg pack's registry values
equal the canonical fixtures; the sanitiser and the poster (core/svg.py); the viewBox cut to the take's band; the
to_svg stage end to end with a fake child (the job, the model folder, the Svg value and report) and its refusals;
the output node storing a sanitised SVG beside its PNG poster; the fake echo/to_svg. With UNLIMITED_SVG_REAL=1 (the
torch extra, the weights in HELMSTUDIO_MODELS/Unlimited-SVG, about 16 GB free) a real logo through the child."""

import json
import os
import re
from pathlib import Path

import pytest
from conftest import CONTRACTS
from PIL import Image, ImageDraw

from core import nodes, svg
from core.graph import RunError
from packs.echo import fake as echo
from packs.unlimited_svg import native

FIXTURES = CONTRACTS / "fixtures/registry"
REAL = os.environ.get("UNLIMITED_SVG_REAL") == "1"
MODELS = Path(os.environ.get("HELMSTUDIO_MODELS", "~/GenAI/models")).expanduser() / "Unlimited-SVG"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"unlimited-svg.{key}.valid.json").read_text())


def test_nodes_workflows_and_models_match_the_fixtures():
    from core import registry

    values = registry.build("native")[0]
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    got_wf = [w for w in values["workflows"]["workflows"] if w["family"] == "unlimited-svg"]
    assert got_wf == fixture("workflows")["workflows"] and got_wf[0]["action"] == "To SVG"
    (got,) = [m for m in values["models"]["models"] if m["family"] == "unlimited-svg"]
    (want,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes", "variants")
    assert {k: got[k] for k in keys} == {k: want[k] for k in keys}


EVIL = (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="x()">'
    '<script>alert(1)</script><a xlink:href="javascript:x()"><rect width="4" height="4" fill="url(http://e/x)"/></a>'
    '<image href="https://e/x.png"/><use href="#r"/><style>@import url(http://e/c.css);</style><!-- hi -->'
    '<foreignObject><div/></foreignObject><rect id="r" fill="url(#g)" onclick="x()" style="fill:url(http://e/y)"/>'
    '<set to="1"/><animate attributeName="href"/><image href="data:image/png;base64,iVBOR"/>'
    '<style>@\\69mport "http://e/x.css"; rect{fill:\\75rl(http://e/a)}</style>'
    '<rect style="background:image-set(&quot;http://e/a.png&quot; 1x)"/><img src="http://e/i"/>'
    '<h:meta xmlns:h="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=http://e"/></svg>'
)


def test_the_sanitiser_drops_every_active_or_outward_part():
    out = svg.sanitise(EVIL)
    for word in ("script", "javascript", "http://e", "onload", "onclick", "foreignObject", "@import", "<set",
                 "<animate", "hi --"):  # fmt: skip
        assert word not in out, word
    assert 'href="#r"' in out and 'fill="url(#g)"' in out and "data:image/png;base64" in out
    assert out.startswith('<svg xmlns="http://www.w3.org/2000/svg"')
    # no namespace in the model's text: added, else an <img> draws nothing
    assert 'xmlns="http://www.w3.org/2000/svg"' in svg.sanitise('<svg viewBox="0 0 2 2"><rect width="1"/></svg>')
    for bad, why in (('<!DOCTYPE svg [<!ENTITY a "b">]><svg>&a;</svg>', "DOCTYPE"), ("<html/>", "not an SVG"),
                     ("<svg><g></svg>", "does not parse"), ("<svg>" + "x" * svg.MAX_BYTES + "</svg>", "4 MB")):  # fmt: skip
        with pytest.raises(svg.SvgError, match=why):
            svg.sanitise(bad)


def test_the_poster_is_the_svg_at_the_size_asked_on_white():
    img = svg.poster('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><rect width="1" height="1" '
                     'fill="red"/></svg>', 40, 20)  # fmt: skip
    assert img.size == (40, 20) and img.getpixel((5, 10)) == (255, 0, 0) and img.getpixel((35, 10)) == (255, 255, 255)


SQUARE = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><path d="M0 0"/></svg>'
)


@pytest.mark.parametrize(("w", "h", "box"), [(768, 512, "0 170.667 1024 682.667"), (512, 1024, "256 0 512 1024"),
                                             (300, 300, "0 0 1024 1024")])  # fmt: skip
def test_the_viewbox_is_cut_to_the_takes_band_of_the_padded_square(w, h, box):
    out = native.band(f"Sure. {SQUARE} trailing", w, h)
    assert f'viewBox="{box}"' in out and f'width="{w}"' in out and f'height="{h}"' in out
    assert 'viewBox="0 0 2 2"' in native.band('<svg width="2px" height="2"><g/></svg>', 1, 1)  # no viewBox: its size
    assert 'viewBox="0 0 1024 1024"' in native.band('<svg width="100%" height="5mm"><g/></svg>', 1, 1)  # units: 1024


def test_no_svg_or_a_cut_one_fails_in_words():
    with pytest.raises(RunError, match="Incomplete SVG"):
        native.band('<svg viewBox="0 0 9 9"><path d="M0 0', 10, 10)
    with pytest.raises(RunError, match="Incomplete SVG: the drawing stopped at the time limit"):
        native.band('<svg viewBox="0 0 9 9"><path d="M0 0', 10, 10, "time")
    with pytest.raises(RunError, match="no SVG"):
        native.band("I cannot draw this.", 10, 10)
    with pytest.raises(RunError, match="does not parse"):
        native.band("<svg><g></svg>", 10, 10)


FAKE_CHILD = """
import json, sys
from pathlib import Path
job = json.load(open(sys.argv[1]))
d = Path(job["run_dir"])
json.dump({"job": job, "files": sorted(p.name for p in d.iterdir()), "links": sorted(p.name for p in d.iterdir() if p.is_symlink())},
          open(Path(job["out"]).parent / "seen.json", "w"))
for s in ("load 0/1", "load 1/1", "draw 16/30000", "check 1/1"):
    print(s, file=sys.stderr, flush=True)
Path(job["out"]).write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><circle r="9" onclick="x()"/></svg>')
json.dump({"tokens": 40, "max_tokens": job["max_tokens"], "temperature": job["temperature"], "device": "cpu",
           "stopped": None, "seconds": {"load": 0, "draw": 0}, "total_s": 0, "peak_gb": 0}, open(job["report"], "w"))
import shutil; shutil.copy(Path(job["out"]).parent / "seen.json", sys.argv[2])
"""


class Ctx:
    node = "to_svg"

    def __init__(self) -> None:
        self.seen, self.outputs = [], []

    def check(self) -> None:
        pass

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((phase, phase_id))

    def output(self, data, **meta) -> None:
        self.outputs.append((data, meta))


class Model:
    def __init__(self, folder: Path | None) -> None:
        self.folder_ = folder

    def files(self, component):
        return [self.folder_ / "model-00001-of-000001.safetensors"] if self.folder_ else []


def test_to_svg_runs_the_child_on_a_model_folder_of_its_own(tmp_path, monkeypatch):
    weights = tmp_path / "Unlimited-SVG"
    weights.mkdir()
    for name in ("model-00001-of-000001.safetensors", "config.json", "modeling_unlimitedsvg.py", ".gitattributes"):
        (weights / name).write_text("upstream")
    script, seen = tmp_path / "fake_child.py", tmp_path / "seen.json"
    script.write_text(FAKE_CHILD)
    monkeypatch.setattr(native, "CHILD", script)
    monkeypatch.setattr(native.child, "run", wrap(native.child.run, str(seen)))
    ctx = Ctx()
    out = native.to_svg(ctx, {"source": Image.new("RGB", (768, 512), "red"), "detail": "loose", "max_tokens": 4000},
                        {"model": Model(weights)})  # fmt: skip
    got = json.loads(seen.read_text())
    assert got["job"]["temperature"] == 0.6 and got["job"]["max_tokens"] == 4000 and got["job"]["time_s"] == 720
    vendored = sorted(p.name for p in native.VENDOR.glob("*.py"))
    assert set(vendored) <= set(got["files"]) and got["links"] == ["config.json", "model-00001-of-000001.safetensors"]
    assert (weights / "modeling_unlimitedsvg.py").read_text() == "upstream"  # never written
    value = out["svg"]
    assert (value["width"], value["height"]) == (768, 512) and 'viewBox="0 170.667 1024 682.667"' in value["svg"]
    assert json.loads(out["report"])["tokens"] == 40 and ctx.seen[-1] == ("checking", "check")
    with pytest.raises(RunError, match="Unlimited-SVG is not downloaded: Models"):
        native.to_svg(ctx, {"source": Image.new("RGB", (8, 8)), "detail": "exact", "max_tokens": 2000},
                      {"model": Model(None)})  # fmt: skip
    monkeypatch.setattr(native, "EXTRA_MODULES", ("no_such_module_svg",))
    with pytest.raises(RunError, match="--extra torch"):
        native.to_svg(ctx, {"source": Image.new("RGB", (8, 8)), "detail": "exact", "max_tokens": 2000},
                      {"model": Model(weights)})  # fmt: skip


def wrap(run, seen: str):
    def run_with_seen(ctx, argv, **kw):  # the fake child copies what it saw out of the temp folder
        return run(ctx, [*argv, seen], **kw)

    return run_with_seen


def test_the_output_node_stores_the_sanitised_svg_beside_its_poster():
    ctx = Ctx()
    text = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="2" height="2" fill="#00f" onclick="x()"/></svg>'
    nodes.output(ctx, {}, {"media": {"svg": text, "width": 800, "height": 400}})
    ((_png, meta),) = ctx.outputs
    assert meta["ext"] == "png" and meta["kind"] == "image" and (meta["width"], meta["height"]) == (800, 400)
    assert b"onclick" not in meta["svg"] and b'fill="#00f"' in meta["svg"] and meta["thumb"] is not None
    with pytest.raises(RunError, match="output: the SVG is not an SVG"):
        Ctx.node = "output"
        nodes.output(ctx, {}, {"media": {"svg": "<html/>", "width": 4, "height": 4}})
    Ctx.node = "to_svg"


def test_the_fake_draws_the_takes_colour_and_size():
    img = Image.new("RGB", (300, 200), (10, 20, 30))
    ImageDraw.Draw(img).rectangle((0, 0, 299, 199), fill=(10, 20, 30))
    out = echo.to_svg(Ctx(), {"source": img, "detail": "loose", "max_tokens": 2000, "delay_ms": 0}, {})
    value = out["svg"]
    assert (value["width"], value["height"]) == (300, 200) and 'fill="#0a141e"' in value["svg"]
    assert json.loads(out["report"])["temperature"] == 0.6
    assert svg.sanitise(value["svg"]) and re.search(r">300x200<", value["svg"])


@pytest.mark.skipif(not REAL, reason="UNLIMITED_SVG_REAL=1: the torch extra and the Unlimited-SVG weights")
def test_a_real_logo_comes_back_as_a_few_exact_shapes():
    img = Image.new("RGB", (512, 512), "white")
    d = ImageDraw.Draw(img)
    d.ellipse((51, 51, 461, 461), fill="#153b85")
    d.polygon([(256, 110), (401, 361), (111, 361)], fill="#fbb515")
    ctx = Ctx()
    out = native.to_svg(ctx, {"source": img, "detail": "exact", "max_tokens": 2000}, {"model": Model(MODELS)})
    report = json.loads(out["report"])
    clean = svg.sanitise(out["svg"]["svg"])
    shapes = re.findall(r"<(path|rect|circle|ellipse|polygon)\b", clean)
    print(report, len(shapes))
    assert 2 <= len(shapes) <= 20 and report["tokens"] < 2000 and report["stopped"] is None
    assert svg.poster(clean, 512, 512).getpixel((256, 60)) != (255, 255, 255)  # the circle's top is drawn
