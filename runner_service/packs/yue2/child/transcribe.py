"""YuE2 Cover's transcription (plan 69 phase 4): `python -I transcribe.py JOB.json` on the SheetSage2 env's Python
(runner_service/envs/sheetsage: Python 3.11, torch 2.8, transformers 4.45), run by packs/yue2/torch.py `transcribe`.

JOB: {sheetsage: the add-on's folder, mert: MERT-v2-FullSong's folder, audio: a WAV, out: a folder, melody_only: bool,
threads: int}. Writes <out>/score.abc: the song as ABC with the voices Vocal and Ins (and chords unless melody_only), as
upstream's covers flow (YuE docs/covers.md: SheetSage2, then YuE2 sings the score).

On the CPU (plan 69 phase 0b: MPS gives the same bytes at 16x the memory, 41 GB); CUDA when there is one (untested).
Offline: the weights load from the folders only (HF_HUB_OFFLINE, local_files_only). SheetSage2 shells out to `ffmpeg`:
the stage puts the runner's on PATH.

stderr is the runner's protocol (core/child.py): progress `load 1/1`, `transcribe 1/1`; on a failure the user reads,
one line `sheetsage: <plain words>`, then exit 1. Library chatter goes to <out>/sheetsage.log."""

import json
import os
import sys
import traceback
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"  # never a download from the child
os.environ["TRANSFORMERS_OFFLINE"] = "1"

PROTO = os.fdopen(os.dup(2), "w", buffering=1)


def say(line: str) -> None:
    PROTO.write(line + "\n")


def main(job: dict) -> None:
    import torch
    from transformers import AutoModel

    torch.set_num_threads(int(job.get("threads", 4)))
    device = "cuda" if torch.cuda.is_available() else "cpu"
    say("load 1/1")
    model = AutoModel.from_pretrained(job["sheetsage"], base_model_path=job["mert"], local_files_only=True,
                                      trust_remote_code=True).eval().to(device)  # fmt: skip
    say("transcribe 1/1")
    with torch.inference_mode():
        r = model.transcribe(job["audio"], output_dir=job["out"], melody_only=bool(job["melody_only"]))
    if not r.get("abc") or r.get("abc_error"):
        raise SystemExit(f"sheetsage: no score from this song ({r.get('abc_error') or 'empty'})")
    (Path(job["out"]) / "score.abc").write_text(r["abc"], encoding="utf-8")


if __name__ == "__main__":
    job = json.loads(Path(sys.argv[1]).read_text())
    log = open(Path(job["out"]) / "sheetsage.log", "w", buffering=1)  # noqa: SIM115 (the process's whole life)
    os.dup2(log.fileno(), 2)  # library chatter (warnings, tqdm) away from the protocol
    sys.stderr = log
    try:
        main(job)
    except SystemExit as e:
        if isinstance(e.code, str):
            say(e.code)
            sys.exit(1)
        raise
    except Exception as e:  # noqa: BLE001 (the user's line; the trace to the log)
        traceback.print_exc()
        say(f"sheetsage: {type(e).__name__}: {str(e).splitlines()[0][:200] if str(e) else 'failed'}")
        sys.exit(1)
