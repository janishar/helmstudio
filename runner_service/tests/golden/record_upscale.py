"""Record plan 82's upscale goldens (tests/test_upscale_golden.py): each method's 2x of each clip in golden/upscale/,
written as the stage writes it (<clip>.<method>.mp4), and the run's report printed. Needs the real weights, MPS and
make pipersr. Re-record only when a pack's pipeline changes on purpose:

    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 python tests/golden/record_upscale.py

The clips were cut once with ffmpeg from two 960x5xx shots of the 2026-12-13 test (frames 60-67, centre crop, a 440 Hz
tone as the sound, x264 crf 12)."""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE.parent.parent))

import test_upscale_golden as g

for name in g.CLIPS:
    for method in g.METHODS:
        out = g.run(method, name)
        (g.GOLDEN / f"{name}.{method}.mp4").write_bytes(out["video"]["mp4"])
        print(name, method, json.dumps(json.loads(out["report"])))
