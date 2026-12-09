"""The unlimited_svg pack (plan 65, Image to SVG; runtime native): Unlimited-SVG's remote code (vendor/, patched for
transformers 5) runs in a child Python process (child/to_svg.py, core.child.run) on the runner's interpreter, whose
venv carries the torch extra (torch, transformers, addict, easydict). Nothing stays resident after a run (the child
exits).

to_svg: the take as a PNG → the child, in a temp folder holding the model folder (vendor/*.py beside links to the
weights folder's files: the weights are never written) → the model's text → its first `<svg>…</svg>`, its viewBox
cut from the padded square to the take's own band (the model draws the 2048² square the take was padded into) and
its size set to the take's → the Svg value (the output node sanitises and rasterises it, core/svg.py); the report
(Text, resolved.texts `to_svg.report`) holds the tokens, the times, the device and the peak. Stop kills the child at
once (core.child)."""

import importlib.util
import json
import re
import sys
import tempfile
from pathlib import Path

from core import child, svg
from core.graph import RunError

PACK = Path(__file__).resolve().parent
CHILD = PACK / "child/to_svg.py"
VENDOR = PACK / "vendor"
EXTRA_MODULES = ("torch", "transformers", "addict", "easydict", "einops", "torchvision")  # the torch extra
TEMPERATURE = {"exact": 0.0, "loose": 0.6}  # the model card: 0-0.3 exact detail, 0.5-0.8 photos (decision 5)
TIME_S = 720  # the child stops drawing after 12 min (~30000 tokens at 50 a second is 10 min; plan 65 phase 0)
IDLE_S = 600  # the child's own limit between progress lines: a cold first load reads 6.7 GB from a slow drive
PHASES = {"load": ("loading the model", "load"), "draw": ("drawing", "draw"), "check": ("checking", "check")}
FIRST_SVG = re.compile(r"<svg\b.*?</svg>", re.DOTALL)
INCOMPLETE = "Incomplete SVG: the drawing stopped at the {}; try Loose or a crop"


def python() -> Path:
    """The runner's own interpreter: the child needs the runner_service venv synced with the torch extra."""
    return Path(sys.executable)


def has_extra() -> bool:
    return all(importlib.util.find_spec(m) for m in EXTRA_MODULES)


def run_dir(weights: Path, into: Path) -> Path:
    """A model folder in `into`: the vendored .py files copied, every other file of `weights` linked (never the
    weights folder's own .py: upstream's unpatched code)."""
    into.mkdir()
    for f in weights.iterdir():
        if f.suffix != ".py" and not f.name.startswith("."):
            (into / f.name).symlink_to(f)
    for f in VENDOR.glob("*.py"):
        (into / f.name).write_bytes(f.read_bytes())
    return into


def band(text: str, width: int, height: int, stopped: str | None = None) -> str:
    """The first SVG of the model's text with its viewBox cut to the take's band of the padded square and its size
    set to the take's; RunError when there is none or it does not parse."""
    m = FIRST_SVG.search(text)
    if not m:
        if "<svg" not in text:
            raise RunError("the model wrote no SVG")
        raise RunError(INCOMPLETE.format("time limit" if stopped == "time" else "length cap"))
    try:
        root = svg.parse(m.group())
    except svg.SvgError as e:
        raise RunError(f"the SVG {e}") from None
    try:
        x, y, w, h = (float(v) for v in re.split(r"[\s,]+", root.get("viewBox", "").strip()))
    except ValueError:  # no viewBox: its own size, else the model's 1024 square
        x, y = 0.0, 0.0
        try:
            w, h = (float(re.sub(r"px$", "", root.get(k, "1024")) or 1024) for k in ("width", "height"))
        except ValueError:  # a percent or unit size
            w, h = 1024.0, 1024.0
    if width >= height:  # ImageOps.pad centres the take: a band across the middle
        y, h = y + h * (1 - height / width) / 2, h * height / width
    else:
        x, w = x + w * (1 - width / height) / 2, w * width / height
    root.set("viewBox", f"{x:g} {y:g} {w:g} {h:g}")
    root.set("width", str(width))
    root.set("height", str(height))
    root.attrib.pop("preserveAspectRatio", None)
    return svg.dump(root)


def to_svg(ctx, params: dict, inputs: dict) -> dict:
    img, model = params["source"], inputs["model"]
    weights = model.files("weights")
    if not weights:  # studio's run check refuses this first (the variant's presence)
        raise RunError(f"{ctx.node}: Unlimited-SVG is not downloaded: Models")
    if not has_extra():
        raise RunError(
            "To SVG is not installed: uv sync --extra torch --extra revoice --extra seedvr2 --extra yue2 (runner_service)"
        )
    with tempfile.TemporaryDirectory(prefix="unlimited-svg-") as tmp:
        tmp = Path(tmp)
        img.save(tmp / "in.png")
        job = {"run_dir": str(run_dir(weights[0].parent, tmp / "model")), "image": str(tmp / "in.png"),
               "out": str(tmp / "out.txt"), "report": str(tmp / "report.json"),
               "temperature": TEMPERATURE[params["detail"]], "max_tokens": int(params["max_tokens"]), "time_s": TIME_S}  # fmt: skip
        (tmp / "job.json").write_text(json.dumps(job))
        env = {"HF_MODULES_CACHE": str(tmp / "modules"), "HF_HUB_OFFLINE": "1", "PYTORCH_ENABLE_MPS_FALLBACK": "1"}
        child.run(ctx, [str(python()), "-I", str(CHILD), str(tmp / "job.json")], cwd=tmp, name="unlimited_svg",
                  phases=PHASES, idle_s=IDLE_S, env=env)  # fmt: skip
        text, report = (tmp / "out.txt").read_text(), json.loads((tmp / "report.json").read_text())
    report["chars"] = len(text)
    try:
        drawing = band(text, *img.size, report.get("stopped"))
    except RunError as e:
        raise RunError(f"{ctx.node}: {e}") from None
    return {"svg": {"svg": drawing, "width": img.width, "height": img.height}, "report": json.dumps(report)}
