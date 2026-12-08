"""The stems pack's child (plan 64 phase 6): `python -I stems.py JOB.json`, run by native.py on the runner's
interpreter (the runner_service venv with the revoice extra).

JOB: {model: htdemucs | bs-roformer-sw, audio: a 44.1 kHz stereo WAV, folder: the model's folder, files: its weight
files, stems: the names to write in order, out: the folder}. Writes <out>/<stem>.wav (44.1 kHz stereo float, as long
as the source) for each of `stems`.

stderr is the runner's protocol (core/child.py): progress `load 1/1`, `separate <n>/<total>` and, on a failure the
user reads, one line `stems: <plain words>`, then exit 1. Library chatter goes to <out>/stems.log."""

import json
import os
import random
import sys
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # roformer.py beside this file, also under python -I
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
os.environ["HF_HUB_OFFLINE"] = "1"  # never a download from the child

PROTO = os.fdopen(os.dup(2), "w", buffering=1)
SR = 44100


class Refusal(Exception):
    """A failure in words the user can act on."""


def say(line: str) -> None:
    PROTO.write(line + "\n")


def device():
    import torch

    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def htdemucs(mix, job: dict) -> dict:
    """htdemucs (the folder Revoice reads): (2, n) → {stem: (2, n)}; shifts=1 with a fixed seed, as Revoice runs it."""
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    say("load 1/1")
    m = get_model("htdemucs", repo=Path(job["folder"])).eval()
    random.seed(0)
    say("separate 1/1")
    with torch.no_grad():
        y = apply_model(m, torch.from_numpy(mix)[None], device=device(), shifts=1, split=True)[0].cpu().numpy()
    return dict(zip(m.sources, y))


def roformer(mix, job: dict) -> dict:
    """BS-Roformer-SW (our own model code, roformer.py) in overlapping chunks: (2, n) → {stem: (2, n)}."""
    import roformer as rf

    say("load 1/1")
    ckpt = next((f for f in job["files"] if f.endswith(".ckpt")), None)
    conf = next((f for f in job["files"] if f.endswith(".yaml")), None)
    if not ckpt or not conf:
        raise Refusal("BS-Roformer-SW is incomplete: download it again in Models")
    dev = device()
    model, names, chunk = rf.load(ckpt, conf)
    model.to(dev).eval()
    y = rf.separate(model, mix, chunk, dev, lambda k, n: say(f"separate {k}/{n}"))
    return dict(zip(names, y))


MODELS = {"htdemucs": htdemucs, "bs-roformer-sw": roformer}


def main() -> int:
    if len(sys.argv) != 2:
        say("stems: usage: stems.py JOB.json")
        return 2
    try:
        job = json.loads(Path(sys.argv[1]).read_text())
        out = Path(job["out"])
        log = open(out / "stems.log", "a", buffering=1)  # noqa: SIM115  (kept open: the process's stdout and stderr)
    except (OSError, ValueError, KeyError, TypeError) as e:
        say(f"stems: The job file cannot be read ({e})")
        return 1
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    sys.stdout = sys.stderr = log
    try:
        import numpy as np
        import soundfile as sf

        if job["model"] not in MODELS:
            raise Refusal(f"The model {job['model']} is not in this version")
        mix, sr = sf.read(job["audio"], dtype="float32", always_2d=True)
        if sr != SR or mix.shape[1] != 2:
            raise Refusal("The sound must be 44.1 kHz stereo")
        if not np.abs(mix).max(initial=0) > 1e-4:
            raise Refusal("No sound in this take")
        got = MODELS[job["model"]](np.ascontiguousarray(mix.T), job)
        for s in job["stems"]:
            y = got[s][:, : mix.shape[0]]
            y = np.pad(y, ((0, 0), (0, mix.shape[0] - y.shape[1])))
            sf.write(out / f"{s}.wav", y.T, SR, subtype="FLOAT")
        return 0
    except Refusal as e:
        say(f"stems: {e}")
    except Exception as e:  # noqa: BLE001  (the one line the user sees; the trace goes to stems.log)
        traceback.print_exc()
        say(f"stems: Split stems failed ({type(e).__name__}: {str(e).splitlines()[0] if str(e) else ''})")
    return 1


if __name__ == "__main__":
    sys.exit(main())
