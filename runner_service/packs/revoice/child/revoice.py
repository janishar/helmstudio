"""The revoice pack's child (docs/plan/47-revoice.md): `python revoice.py scan|run JOB.json`, run by native.py on the
runner's interpreter (the runner_service venv with the revoice extra). JOB and its outputs: ../GOTCHAS.md "The child's CLI".

stderr is the runner's protocol (core/child.py): progress `<phase> <n>/<total>` (separate, diarize, convert, mix) and,
on a failure the user reads, one line `revoice: <plain words>`, then exit 1. Everything the libraries print goes to
<work>/revoice.log instead, so no load chatter or tqdm bar reaches the runner. stdout is discarded."""

import json
import os
import sys
import time
import traceback
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent))  # beside this file, also under python -I
import mix

SR = mix.SR
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
os.environ["HF_HUB_OFFLINE"] = os.environ["TRANSFORMERS_OFFLINE"] = "1"  # never a download from the child

PROTO = os.fdopen(os.dup(2), "w", buffering=1)


class Refusal(Exception):
    """A failure in words the user can act on."""


T0 = time.monotonic()


def say(line: str) -> None:
    PROTO.write(line + "\n")
    print(f"[{time.monotonic() - T0:6.1f} s] {line}", flush=True)  # the times, in revoice.log


def main() -> int:
    if len(sys.argv) != 3 or sys.argv[1] not in ("scan", "run"):
        say("revoice: usage: revoice.py scan|run JOB.json")
        return 2
    try:
        job = json.loads(Path(sys.argv[2]).read_text())
        work = Path(job["work"])
        work.mkdir(parents=True, exist_ok=True)
        log = open(work / "revoice.log", "a", buffering=1)  # noqa: SIM115  (kept open: the process's stdout and stderr)
    except (OSError, ValueError, KeyError, TypeError) as e:
        say(f"revoice: The job file cannot be read ({e})")
        return 1
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    sys.stdout = sys.stderr = log
    print(f"--- {time.strftime('%F %T')} {sys.argv[1]} {sys.argv[2]}", flush=True)
    try:
        (scan if sys.argv[1] == "scan" else run)(job, work)
        return 0
    except Refusal as e:
        say(f"revoice: {e}")
    except Exception as e:  # noqa: BLE001  (the one line the user sees; the trace goes to revoice.log)
        traceback.print_exc()
        say(f"revoice: Revoice failed ({type(e).__name__}: {str(e).splitlines()[0] if str(e) else ''})")
    return 1


def pick(seams: dict, name: str, what: str):
    """The model behind a seam (models.SEPARATORS, DIARIZERS, CONVERTERS) by the job's name for it."""
    if name not in seams:
        raise Refusal(f"The {what} {name} is not in this version")
    return seams[name]


def read48(path: str) -> np.ndarray:
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    if y.shape[1] == 1:
        y = np.repeat(y, 2, 1)
    if sr != SR:
        y = librosa.resample(y.T, orig_sr=sr, target_sr=SR).T
    return np.ascontiguousarray(y[:, :2], np.float32)


def stems(job: dict, work: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(mix, dialogue, background), each (n, 2) at 48 kHz; separates only when the stems are not in work."""
    m = read48(job["audio"])
    d, b = work / "dialogue.wav", work / "background.wav"
    if d.exists() and b.exists():
        say("separate 1/1")
        return m, read48(str(d)), read48(str(b))
    import models

    separate = pick(models.SEPARATORS, job.get("separator", "htdemucs"), "separator")
    say("separate 0/1")
    dia, bg = separate(m, SR, job["models"])
    for p, y in ((d, dia), (b, bg)):
        models.write(str(p) + ".part.wav", y, SR)
        os.replace(str(p) + ".part.wav", p)
    say("separate 1/1")
    return m, dia.astype(np.float32), bg.astype(np.float32)


def scan(job: dict, work: Path) -> None:
    import models

    m, dia, bg = stems(job, work)
    mono = dia.mean(1)
    dialogue_db = mix.active_db(mono)
    if dialogue_db <= mix.FLOOR_DB:  # nothing above -60 dBFS: DiariZen fails on silence ("negative dimensions")
        raise Refusal("No speech found in this take")
    say("diarize 0/1")
    diarize = pick(models.DIARIZERS, job.get("diarizer", "diarizen"), "diarizer")
    turns, overlaps = diarize(librosa.resample(mono, orig_sr=SR, target_sr=16000), job["models"], work,
                              int(job.get("max_speakers") or 0))  # fmt: skip
    say("diarize 1/1")
    if not turns:
        raise Refusal("No speech found in this take")
    sp = mix.speakers(turns)
    spans = [(s["start"], s["end"]) for g in sp for s in g["spans"]]
    out = {
        "duration_s": round(len(m) / SR, 3),
        "speakers": sp,
        "others": mix.others(mono, spans, dialogue_db),
        "overlaps": [{"start": round(a, 3), "end": round(b, 3)} for a, b in mix.merge(overlaps, 0.0)],
        "background_db": mix.active_db(bg.mean(1)),
        "dialogue_db": dialogue_db,
        "stems": {"dialogue": str(work / "dialogue.wav"), "background": str(work / "background.wav")},
    }
    Path(job["out"]).write_text(json.dumps(out, indent=1))


def run(job: dict, work: Path) -> None:
    m, dia, bg = stems(job, work)
    n = len(m)
    todo = []
    for s in job["spans"]:
        # an end past the sound is held to it (the sound can be a few ms shorter than the picture studio measures)
        a, b = round(float(s["start"]) * SR), min(round(float(s["end"]) * SR), n)
        if not 0 <= a < b:
            raise Refusal(f"The span {s['start']}–{s['end']} s of {s.get('speaker', '?')} is outside the take")
        if s.get("target"):
            if not Path(s["target"]).is_file():
                raise Refusal(f"The voice for {s.get('speaker', '?')} is missing")
            todo.append((s, a, b))
    import models

    converter = pick(models.CONVERTERS, job.get("converter", "seedvc"), "converter")
    vc = converter(job) if todo else None
    models.torch.manual_seed(0)  # the diffusion noise: the same take for the same job
    mono = dia.mean(1)
    plan = [(s, a, b, mix.pieces(b - a, mix.cuts(mono[a:b]))) for s, a, b in todo]
    total = sum(len(p) for *_, p in plan)
    say(f"convert 0/{total}")
    out_dia, rows, done, cpu, refs = dia.copy(), [], 0, 0, {}
    tmp = work / "pieces"
    tmp.mkdir(exist_ok=True)
    for s, a, b, ps in plan:
        parts, raw = [], 0
        for pa, pb in ps:
            f = tmp / f"{done}.wav"
            models.write(str(f), mono[a + pa : a + pb], SR)
            try:
                y = vc.convert(str(f), s["target"], int(job.get("steps", 30)))
            except RuntimeError as e:  # MPS refuses some shapes ("Output channels > 65536"): this piece on CPU
                if vc.dev.type != "mps":
                    raise
                print(f"piece {done} on CPU after: {e}", flush=True)
                y = vc.convert(str(f), s["target"], int(job.get("steps", 30)), models.torch.device("cpu"))
                cpu += 1
            y = librosa.resample(y, orig_sr=vc.sr, target_sr=SR)
            raw += len(y)
            parts.append(mix.fit(y, pb - pa))
            f.unlink()
            done += 1
            say(f"convert {done}/{total}")
        raw -= sum(ps[k][1] - ps[k + 1][0] for k in range(len(ps) - 1))  # the crossfade overlaps
        conv = mix.join(parts, ps, b - a)
        mix.place(out_dia, conv, a, mono[a:b])
        if s["target"] not in refs:
            refs[s["target"]] = librosa.load(s["target"], sr=16000, mono=True)[0]
        match = vc.match(librosa.resample(conv, orig_sr=SR, target_sr=16000), refs[s["target"]])
        rows.append({"speaker": s.get("speaker", ""), "start": s["start"], "end": s["end"], "samples": b - a,
                     "raw_ms": round(raw / SR * 1000, 1), "diff_ms": round((raw - (b - a)) / SR * 1000, 1),
                     "match": round(match, 3)})  # fmt: skip
    say("mix 0/1")
    g = 10 ** (max(-24.0, min(6.0, float(job.get("background_db", 0.0)))) / 20)
    y = bg * g + out_dia
    peak = float(np.abs(y).max())
    if peak > 0.99:
        y *= 0.99 / peak
    models.write(job["out"], y, SR)
    say("mix 1/1")
    notes = [f"{cpu} piece{'s' if cpu > 1 else ''} ran on CPU"] if cpu else []
    by: dict[str, tuple[int, float]] = {}
    for r in rows:  # each speaker's voice match: the mean over its spans, weighted by length
        w, m = by.get(r["speaker"], (0, 0.0))
        by[r["speaker"]] = (w + r["samples"], m + r["match"] * r["samples"])
    speakers = [{"speaker": k, "match": round(m / w, 2)} for k, (w, m) in by.items()]
    Path(job["report"]).write_text(json.dumps({"notes": notes, "pieces": total, "cpu_pieces": cpu, "timing": "exact",
                                               "speakers": speakers, "spans": rows}, indent=1))  # fmt: skip


if __name__ == "__main__":
    sys.exit(main())
