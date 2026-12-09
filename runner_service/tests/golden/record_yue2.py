"""Record the yue2 pack's golden from upstream's own code path: one YuE2Pipeline call (yue2-infer at the runner's
pinned commit, the yue2 extra), bf16 model, fp32 VAE, the local model folders, on this env's torch:

    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 python tests/golden/record_yue2.py \
        [--weights ~/GenAI/models] [--out tests/golden/yue2]

The case is upstream's own example request (examples/song.json: two sections, eight lines, Plan full, seed 831001).
Writes <name>.json (the case, the sha256 of the whole PCM 16-bit, quantized as the pack does, the score's sha256, the
token counts, length, RMS, peak, timing, versions), <name>.abc (the planned score) and <name>.wav (its first 2 s).
tests/test_yue2_golden.py runs the pack's workflow and compares. Loads about 7.3 GB, peaks near 10: one YuE2 process
at a time, never beside another model process. Goldens are made on torch 2.15 (plan 69, Phase 0 result)."""

import argparse
import hashlib
import json
import platform
import sys
import time
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

NAME = "song-s831001"
KEEP_S = 2.0
CASE = {
    "name": NAME,
    "prompt": "English, warm piano pop, expressive female voice, acoustic piano, rounded bass and light drums, "
    "lyrical memorable melody, unhurried phrasing, 88 BPM",
    "lyrics": "[Verse]\nNeon fades along the lane\nFootsteps keep the time of rain\nFold the night and leave it here\n"
    "Morning has a sky to clear\n\n[Chorus]\nLet the day come into view\nEvery road begins with you\n"
    "Hold a little room for light\nWe will sing beyond the night",
    "plan": "full",
    "seed": 831001,
}


def main() -> None:
    import numpy as np
    import torch
    from yue2 import YuE2Pipeline

    from core import loaders_torch as lt
    from core.media import pcm16

    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", type=Path, default=Path.home() / "GenAI/models")
    ap.add_argument("--out", type=Path, default=HERE / "yue2")
    args = ap.parse_args()
    dev = lt.device()
    t = time.perf_counter()
    pipe = YuE2Pipeline(args.weights / "YuE2-3B", args.weights / "YuE2-Vae", device=dev, verify_hashes=False,
                        progress=False)  # fmt: skip
    song = pipe(CASE["prompt"], CASE["lyrics"], cot=CASE["plan"], seed=CASE["seed"])
    total_s = time.perf_counter() - t
    rate, pcm = song.sample_rate, pcm16(song.audio)
    args.out.mkdir(parents=True, exist_ok=True)
    with wave.open(str(args.out / f"{NAME}.wav"), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm[: int(KEEP_S * rate) * 4])
    (args.out / f"{NAME}.abc").write_text(song.abc, encoding="utf-8")
    import transformers

    audio = song.audio.astype(np.float64)
    case = CASE | {
        "sha256": hashlib.sha256(pcm).hexdigest(), "abc_sha256": hashlib.sha256(song.abc.encode()).hexdigest(),
        "abc_tokens": len(song.semantic.plan.abc_ids), "semantic_tokens": len(song.semantic.tokens),
        "truncated": song.truncated, "sample_rate": rate, "channels": 2, "duration_s": round(len(audio) / rate, 4),
        "rms": round(float(np.sqrt((audio**2).mean())), 4), "peak": round(float(np.abs(audio).max()), 4),
        "total_s": round(total_s, 1), "timing": {k: round(v, 1) for k, v in (("abc_s", song.timing["abc"]["seconds"]),
        ("semantic_s", song.timing["semantic"]["seconds"]), ("nar_s", song.timing["nar_seconds"]),
        ("vae_s", song.timing["vae_seconds"]))},
        "versions": {"torch": torch.__version__, "transformers": transformers.__version__,
                     "yue2-infer": __import__("importlib.metadata").metadata.version("yue2-infer"),
                     "python": platform.python_version()},
        "device": f"{dev}, {platform.machine()}, {platform.system()} {platform.release()}",
    }  # fmt: skip
    (args.out / f"{NAME}.json").write_text(json.dumps(case, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps({k: v for k, v in case.items() if k not in ("lyrics", "prompt")}))


if __name__ == "__main__":
    main()
