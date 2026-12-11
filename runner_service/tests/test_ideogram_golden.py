"""The ideogram pack against its own goldens (tests/golden/ideogram-4-6, plan 77 W5): runs the pack's ideogram-4-6
workflow in-process (graph.run with a real residency manager on the GPU, test_qwen_golden.Bench) and compares the PNG
with tests/golden/compare.py (bar 30 dB). Recorded by the pack itself on MPS (`--record`): no reference stack runs it
as the pack does (text encoded alone, CPU noise; plan 77 Left open), so they guard the pack against itself. The edits
read the t2i golden as image 1: re-record them after it. Loads real weights (17-26 GB a run, parts in sequence):
never alongside another process that holds a model.

    uv run --extra torch python tests/test_ideogram_golden.py [case ...] [--record]
    uv run --extra torch pytest -m gpu -s tests/test_ideogram_golden.py

Variant dev: bf16 files, int8 quantized at load (as Qwen Image). Measured numbers: packs/ideogram/GOTCHAS.md."""

import argparse
import json
import sys
import time
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from test_qwen_golden import Bench, compare, ref_value

GOLDEN = HERE / "golden"
DIR = "ideogram-4-6"
BAR = 30
FOX = 'A red fox standing in snow in a pine forest at sunrise, next to a wooden sign that reads "HELMSTUDIO".'
EDIT = 'Change the sign text to "IDEOGRAM" and put a red scarf on the fox.'
T2I = f"{DIR}/t2i-1024-s42.png"
CASES = {
    "t2i-1024-s42": {"prompt": FOX},
    "t2i-bf16-1024-s42": {"prompt": FOX, "precision": "bf16"},
    "edit1-s42": {"prompt": EDIT, "refs": [T2I]},
    "edit1-nosnap-s42": {"prompt": EDIT, "refs": [T2I], "snapback": False},
    "edit2-s42": {"prompt": "Put the blue knitted hat from image 2 on the head of the fox in image 1.",
                  "refs": [T2I, f"{DIR}/input-hat.png"]},
    # plan 77 W12: the TurboTime add-on at 8 and 4 steps (needs Ideogram-4.6-TurboTime)
    "t2i-turbo8-1024-s42": {"prompt": FOX, "steps": "8"},
    "t2i-turbo4-1024-s42": {"prompt": FOX, "steps": "4"},
    # plan 77 W13: a 4K wide run, 4 steps, Chunked decode in bands (≈ 20 min; not in the default list)
    "t2i-turbo4-4k-wide-s42": {"prompt": FOX, "steps": "4", "size": (4096, 2304)},
}  # fmt: skip
SLOW = {"t2i-turbo4-4k-wide-s42"}  # run by name only


class IdeogramBench(Bench):
    def __init__(self) -> None:
        super().__init__()
        self.workflow = next(w for p in self.packs for w in p.workflows if w["id"] == "ideogram-4-6")

    def nodes(self, case: dict) -> dict:
        """The workflow (enhance bypassed, as its template) with a case: 1024² for text to image, auto for edits."""
        n = json.loads(json.dumps(self.workflow["nodes"]))
        refs = case.get("refs", [])
        n["prompt"]["params"]["text"] = case["prompt"]
        n["seed"]["params"]["seed"] = 42
        w, h = case.get("size", (1024, 1024))
        n["canvas"]["params"] |= {"width": w, "height": h, "mode": "auto" if refs else "fixed"}
        n["sample"]["params"]["steps"] = case.get("steps", "12")
        n["decode"]["params"]["mode"] = case.get("decode", "chunked")
        n["encode"]["params"]["refs"] = [{"image": ref_value(i, r)} for i, r in enumerate(refs, 1)]
        n["decode"]["params"]["snapback"] = case.get("snapback", True)
        n["model"]["params"] |= {"variant": "dev", "precision": case.get("precision", "int8")}
        del n["enhance"]  # bypassed: spliced out as studio does (its outputs rewired to the pass-through inputs)
        n["encode"]["in"]["prompt"], n["sample"]["in"]["canvas"] = "prompt.text", "canvas.canvas"
        return n


def case(bench: IdeogramBench, name: str, record: bool = False) -> dict:
    golden = GOLDEN / DIR / f"{name}.png"
    t = time.monotonic()
    r = bench.run(bench.nodes(CASES[name]))
    r["total_s"] = round(time.monotonic() - t, 1)
    steps = [s for _, s in r["steps"]]
    r["s_per_step"] = round((steps[-1] - steps[0]) / (len(steps) - 1), 2) if len(steps) > 1 else None
    if record:
        golden.write_bytes(r["png"])
    r["psnr"], r["compare"] = compare(golden, r["png"])
    r["exact"] = r["png"] == golden.read_bytes()
    r["ok"] = r["psnr"] >= BAR
    return r


@pytest.fixture(scope="module")
def bench():
    pytest.importorskip("torch")
    from core import pack

    if not (pack.models_root() / "Ideogram-4.6-dev").is_dir():
        pytest.skip("Ideogram-4.6-dev is not in the models folder")
    b = IdeogramBench()
    yield b
    b.residency.unload()


@pytest.mark.gpu
@pytest.mark.parametrize("name", [c for c in CASES if c not in SLOW])
def test_matches_the_golden(bench, name):
    r = case(bench, name)
    print(name, r["compare"], r["s"], r["peak_gb"])
    assert r["ok"]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cases", nargs="*", default=[c for c in CASES if c not in SLOW], choices=list(CASES))
    ap.add_argument("--record", action="store_true")
    args = ap.parse_args()
    b = IdeogramBench()
    failed = False
    for name in args.cases:
        r = case(b, name, args.record)
        failed |= not r["ok"]
        print(json.dumps({"case": name, "compare": r["compare"], "exact": r["exact"], "total_s": r["total_s"],
                          "s": r["s"], "s_per_step": r["s_per_step"], "peak_gb": r["peak_gb"]}), flush=True)  # fmt: skip
    b.residency.unload()
    sys.exit(1 if failed else 0)
