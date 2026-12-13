"""One ACE Music V1 Flash run (plan 81): `python -I acemusic.py JOB.json` on the runner env's own Python (the mlx env:
the `ace-music` extra), run by packs/ace_music/common.py. Upstream's Pipeline as its CLI drives it (acemusic.generate,
and the Rust `acemusic retake`): two worker processes (the looped LM with its DSpark drafter; the DiT with the spectral
decoder) that stream windows while the LM writes, then exit with this process.

JOB: {models, out, backend: [args], options: upstream's request options (a song, a cover, a score render) | fork:
{root, id, seconds | abc_prefix} (a Retake of the restored session root/id: kept audio up to `seconds`, or the score's
opening bars `abc_prefix`), seed}. Writes the session folder under <out> and <out>/result.json {session}.

stderr is the runner's protocol (core/child.py): `load 1/1`, `plan 1/1`, `score 1/1`, `music <s>/<of s>`; a failure
the user reads: one line `acemusic: <plain words>`, then exit 1. Library chatter and the workers' logs go to the
session's logs/ and <out>/acemusic.log."""

import argparse
import json
import os
import sys
import traceback
from pathlib import Path

PROTO = os.fdopen(os.dup(2), "w", buffering=1)
RATE = 48000


def say(line: str) -> None:
    PROTO.write(line + "\n")


def main(job: dict) -> None:
    from acemusic.backend import add_model_arguments, worker_commands
    from acemusic.options import validate_options
    from acemusic.pipeline import Pipeline
    from acemusic.session import Session

    class Watched(Session):
        """A session that reports its stages on the protocol as upstream emits them."""

        seconds = 0.0  # the plan's length

        def emit(self, event, **fields):
            super().emit(event, **fields)
            if event == "status" and fields.get("status") == "running":
                say("load 1/1")
            elif event == "metadata":
                self.seconds = float((fields.get("metadata") or {}).get("duration") or 0)
                say("plan 1/1")
            elif event == "abc":
                say("score 1/1")
            elif event == "audio":
                done = max(1, int(fields["end"] / RATE))
                say(f"music {done}/{max(done, int(self.seconds) or done)}")

        def new_branch(self, root, options):
            return Watched(root, options)

    parser = argparse.ArgumentParser()
    add_model_arguments(parser)
    args = parser.parse_args(["--models", job["models"], "--bits", "16", *job.get("backend", [])])
    out = Path(job["out"])
    try:
        if fork := job.get("fork"):
            src = Watched.restore(Path(fork["root"]), fork["id"])
            if fork.get("abc_prefix") is not None:
                session = src.fork_score(out, job["seed"], fork["abc_prefix"])
            else:
                session = src.fork(out, job["seed"], fork["seconds"])
        else:
            session = Watched(out, validate_options(job["options"]))
    except ValueError as e:
        raise SystemExit(f"acemusic: {e}") from None
    pipe = Pipeline(worker_commands(args), session.directory / "logs", quiet=True)
    try:
        pipe.run(session)
    finally:
        pipe.close()
    if session.status != "complete":
        why = next((e["message"] for e in reversed(session.events) if e["event"] == "error"), "") or session.status
        raise SystemExit(f"acemusic: {str(why).splitlines()[0][:200]}")
    (out / "result.json").write_text(json.dumps({"session": str(session.directory)}))


if __name__ == "__main__":
    job = json.loads(Path(sys.argv[1]).read_text())
    log = open(Path(job["out"]) / "acemusic.log", "w", buffering=1)  # noqa: SIM115 (the process's whole life)
    os.dup2(log.fileno(), 2)  # library chatter (loguru, transformers) away from the protocol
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
        say(f"acemusic: {type(e).__name__}: {str(e).splitlines()[0][:200] if str(e) else 'failed'}")
        sys.exit(1)
