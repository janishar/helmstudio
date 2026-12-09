"""Stage functions of the stems pack (plan 64 phase 6, runtime native; contracts/README.md "Stems"): the models run
in a child Python process (child/stems.py, core.child.run) on the runner's interpreter, whose venv carries the revoice
extra (demucs for htdemucs; rotary-embedding-torch and einops for BS-Roformer-SW, our own model code in
child/roformer.py). Nothing stays resident after a run.

split: the take's sound (44.1 kHz stereo) → the child separates it with the Model's variant → one Audio value per
stem (44.1 kHz stereo, as long as the source), each tagged `stem` so studio files it under the source take."""

import importlib.util
import json
import sys
import tempfile
from pathlib import Path

from core import child, media
from core.graph import RunError

PACK = Path(__file__).resolve().parent
CHILD = PACK / "child/stems.py"
SR = 44100
IDLE_S = 300  # the child's own limit between progress lines: a first load from a slow drive
# the variant → (the component holding its weights, the stems it makes in the run's output order)
MODELS = {"htdemucs": ("htdemucs", ("vocals", "drums", "bass", "other")),
          "bs-roformer-sw": ("roformer", ("vocals", "drums", "bass", "other", "guitar", "piano"))}  # fmt: skip
TITLES = {"htdemucs": "htdemucs", "bs-roformer-sw": "BS-Roformer-SW"}
EXTRA = {"htdemucs": ("demucs", "soundfile"), "bs-roformer-sw": ("rotary_embedding_torch", "einops", "soundfile")}
PHASES = {"load": ("loading the model", "load"), "separate": ("separating", "separate")}


def python() -> Path:
    """The runner's own interpreter: the child needs the runner_service venv synced with the revoice extra."""
    return Path(sys.executable)


def has_extra(variant: str) -> bool:
    return all(importlib.util.find_spec(m) for m in EXTRA[variant])


def split(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    variant = model.variant
    if variant not in MODELS:
        raise RunError(f"{ctx.node}: {variant} is not a stems model")
    component, stems = MODELS[variant]
    files = model.files(component)
    if not files:  # studio's run check refuses this first (the variant's presence)
        raise RunError(f"{ctx.node}: {TITLES[variant]} is not downloaded: Models")
    if not has_extra(variant):
        raise RunError(
            "Split stems is not installed: uv sync --extra torch --extra revoice --extra seedvr2 --extra yue2 (runner_service)"
        )
    with tempfile.TemporaryDirectory(prefix="stems-") as tmp:
        tmp = Path(tmp)
        (tmp / "source").write_bytes(src["data"])
        try:
            media.ffmpeg(["-protocol_whitelist", "file", "-i", str(tmp / "source"), "-map", "0:a:0", "-ar", str(SR),
                          "-ac", "2", "-c:a", "pcm_f32le", str(tmp / "in.wav")])  # fmt: skip
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take's sound cannot be read ({e})") from None
        job = {"model": variant, "audio": str(tmp / "in.wav"), "folder": str(model.folder(component)),
               "files": [str(f) for f in files], "stems": list(stems), "out": str(tmp)}  # fmt: skip
        (tmp / "job.json").write_text(json.dumps(job))
        child.run(ctx, [str(python()), "-I", str(CHILD), str(tmp / "job.json")], cwd=tmp, name="stems",
                  phases=PHASES, idle_s=IDLE_S, env={"PYTORCH_ENABLE_MPS_FALLBACK": "1"})  # fmt: skip
        out = {}
        for s in stems:
            pcm = media.pcm((tmp / f"{s}.wav").read_bytes(), SR, 2)
            out[s] = {"wav": pcm, "sample_rate": SR, "channels": 2, "duration_s": len(pcm) / 4 / SR, "stem": s}
    return out
