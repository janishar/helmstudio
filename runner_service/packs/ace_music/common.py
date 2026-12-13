"""ACE Music V1 Flash stages (plan 81), shared by mlx.py (the Mac: upstream's MLX backends) and torch.py (NVIDIA:
upstream's PyTorch DiT and transformers LM; declared, untested). Each song runs upstream's own Pipeline in one child
process (child/acemusic.py, core.child: progress lines, cancel kills its whole process group, workers included), so
nothing stays loaded between runs and the runner's residency manager holds nothing for it.

- song: a new session from the description, lyrics and settings (upstream's validate_options, as its CLI: AB3, 15
  steps, no guidance, fixed windows, streamed); a wired `source` (a cover's or an edited score) is followed as given.
- retake: upstream's Session.fork (keep up to a time) or fork_score (keep the score's opening bars) of the Source take's
  saved session, restored from its Retake state and its own WAV.
- transcribe (ace-music-cover): an ACE Music take's own score and lyrics, else SheetSage2's score (YuE2 Cover's child on
  envs/sheetsage).
- score (ace-music-score): an edited ABC checked with upstream's checker, handed on with the take's own description and
  lyrics.

The take (contracts/README.md, ACE Music songs): the raw PCM (`audio.f32`, upstream's music.wav is a loudness-gained
listening copy) as PCM 16-bit; its score (`state["abc"]`, Score first) with MIDI and MusicXML exports (export.py); its
Retake state, a zip of the session's state.npz and events.jsonl (`state`, <prefix><n>.state.zip). A Retake finds it
as its Source's key with .wav → .state.zip, and rebuilds audio.f32 from the Source's WAV: the WAV is that PCM at 16 bits,
so the kept start repeats the take's samples exactly."""

import importlib.util
import io
import json
import logging
import os
import re
import sys
import tempfile
import wave
import zipfile
from pathlib import Path

import numpy as np

from core import child, media
from core.graph import RunError
from packs.ace_music import export
from packs.yue2.abc_check import reason

log = logging.getLogger("ace-music")

PACK = Path(__file__).resolve().parent
RATE = 48000
MAX_TEXT = 4096  # upstream: caption + lyrics
TOO_LONG = "Description + lyrics over 4,096"
NOT_ACE = "ACE Music takes only"
IDLE_S = 300  # the child's own idle limit: no progress line for this long fails the run
STATE_LIMIT = 256 << 20  # a Retake state (a 10 min song's is a few MB)
STATE_FILES = ("state.npz", "events.jsonl")
PHASES = {"load": ("loading", "load"), "plan": ("planning", "plan"), "score": ("writing the score", "score"),
          "music": ("making music", "music")}  # fmt: skip
FLAT = {"Eb": "E♭", "Ab": "A♭", "Bb": "B♭"}  # the plan's spelling ("B♭ major")
TIME = {"2/4": "2", "3/4": "3", "4/4": "4", "6/8": "6"}  # upstream: beats per bar
SAMPLING = {"plan": "plan_temperature", "abc": "score_temperature", "music": "music_temperature"}
SHEETSAGE = PACK.parents[1] / "envs/sheetsage/.venv/bin/python"  # make sheetsage (uv sync --project envs/sheetsage)
TRANSCRIBE = PACK.parent / "yue2/child/transcribe.py"  # YuE2 Cover's SheetSage2 child (plan 69 phase 4)
TRANSCRIBE_PHASES = {"load": ("loading SheetSage2", "load"), "transcribe": ("transcribing", "transcribe")}
COVER_MAX_S = 600  # studio refuses a longer Source first (422 "Source over 10:00")


def offered(workflow: dict) -> bool:
    """Registration gate (core.registry): ace-music-cover only where envs/sheetsage is set up (as yue2-cover: the Mac
    app's bundle has none, plan 69 decision 11)."""
    return SHEETSAGE.is_file() or all(n["kind"] != "ace-music/transcribe" for n in workflow["nodes"].values())


# --- the child


def _backend(ctx) -> list[str]:
    """Upstream's backends: MLX on the Mac (its defaults there), PyTorch and the transformers LM on CUDA."""
    return ["--backend", "pytorch", "--lm-backend", "transformers"] if str(ctx.device).startswith("cuda") else []


def _run(ctx, model, job: dict, tmp: Path) -> Path:
    """Run one session in the child; the finished session's folder."""
    if importlib.util.find_spec("acemusic") is None:
        raise RunError(f"{ctx.node}: ACE Music is not installed (uv sync --project envs/mlx --extra ace-music)")
    out = tmp / "out"
    out.mkdir()
    job = job | {"models": str(model.folder().resolve()), "out": str(out), "backend": _backend(ctx)}
    (tmp / "job.json").write_text(json.dumps(job))
    env = {"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "ACEMUSIC_WEIGHT_BITS": "16",
           "XDG_CONFIG_HOME": str(tmp / "xdg"), "XDG_DATA_HOME": str(tmp / "xdg")}  # fmt: skip
    child.run(ctx, [sys.executable, "-I", str(PACK / "child/acemusic.py"), str(tmp / "job.json")], cwd=tmp,
              name="acemusic", phases=PHASES, idle_s=IDLE_S, env=env)  # fmt: skip
    return Path(json.loads((out / "result.json").read_text())["session"])


def _metadata(npz) -> dict:
    """A session's saved header (upstream Session.save: id, options, state, status, committed)."""
    with np.load(npz, allow_pickle=False) as f:
        return json.loads(f["metadata"].item())


def _audio(ctx, session: Path) -> dict:
    """The finished session as the take's Audio value: its PCM, its score and exports, its Retake state."""
    pcm = np.fromfile(session / "audio.f32", dtype="<f4").reshape(-1, 2)
    if not len(pcm) or not np.isfinite(pcm).all():
        raise RunError(f"{ctx.node}: the model made no usable audio")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name in STATE_FILES:
            z.write(session / name, name)
    out = {"wav": media.pcm16(pcm), "sample_rate": RATE, "duration_s": len(pcm) / RATE, "channels": 2,
           "state": buf.getvalue()}  # fmt: skip
    if abc := (_metadata(session / "state.npz").get("state") or {}).get("abc"):
        out["score"] = {"abc": abc, "plan": "full"} | export.exports(abc)
    return out


# --- a Source take's Retake state


def state_key(key: str) -> str:
    """The Retake state's key beside a take's WAV: <prefix><n>.wav → <prefix><n>.state.zip."""
    return re.sub(r"\.wav$", "", key) + ".state.zip"


def _fetch_state(ctx, src: dict | None, tmp: Path) -> Path | None:
    """The Source take's Retake state, downloaded into tmp; None for a take ACE Music did not make."""
    if not src or not src.get("key", "").endswith(".wav"):
        return None
    path = tmp / "state.zip"
    if ctx._call(ctx.store.download(state_key(src["key"]), path, STATE_LIMIT)) is None:
        return None
    return path


def _saved(path: Path) -> dict:
    """The saved header inside a Retake state zip."""
    with zipfile.ZipFile(path) as z:
        return _metadata(io.BytesIO(z.read("state.npz")))


def bars_prefix(abc: str, bars: int) -> tuple[str, int]:
    """The score up to its last whole line group (Vocal and Ins) within `bars` bars, as upstream's fork_score takes it
    (a prefix ending at a barline, or the header alone), and the bars it keeps."""
    lines = abc.rstrip().split("\n")
    k = next((i for i, x in enumerate(lines) if x.startswith("K:")), None)
    if k is None:
        raise RunError("No score")
    cut, kept, voice, pending = k + 1, 0, None, 0
    for i in range(k + 1, len(lines)):
        line = lines[i].strip()
        if line.startswith("V:"):
            voice = line[2:].split()[0] if line[2:].split() else None
        elif line and not line.startswith(("%", "M:", "K:")):
            if voice == "Vocal":
                pending = sum(int(m[1] or 1) if (m := re.fullmatch(r"\s*Z(\d)?\s*", b)) else 1
                              for b in line.rstrip("|").split("|"))  # fmt: skip
            elif voice == "Ins":
                if kept + pending > bars:
                    break
                kept, cut = kept + pending, i + 1
    return "\n".join(lines[:cut]) + "\n", kept


# --- stages


def song(ctx, params: dict, inputs: dict) -> dict:
    model, seed, src = inputs["model"], inputs["seed"], inputs.get("source") or {}
    caption = inputs["prompt"].strip() or src.get("caption", "")
    lyrics = "" if params["instrumental"] else (params["lyrics"].strip() or src.get("lyrics", ""))
    if not caption:
        raise RunError(f"{ctx.node}: describe the song (genre, voice, instruments, mood)")
    if params["instrumental"] and "instrumental" not in caption.lower():
        caption = "Instrumental, " + caption
    if len(caption) + len(lyrics) > MAX_TEXT:
        raise RunError(TOO_LONG)
    key = params["key"]
    options = {
        "caption": caption, "lyrics": lyrics, "seed": seed, "abc": params["score_first"], "music": True,
        "duration": params["seconds"] or None, "bpm": params["bpm"] or None,
        "keyscale": None if key == "auto" else FLAT.get(key.split()[0], key.split()[0]) + " " + key.split()[1],
        "timesignature": TIME.get(params["time"]),
        "sampling": {stage: {"temperature": params[p]} for stage, p in SAMPLING.items() if params[p]},
        # upstream's CLI (acemusic.generate): AB3 with 15 steps (16 DiT passes, the evaluated recipe), no guidance
        "sampler": "ab3", "steps": 15, "cfg_scale": 1, "fixed_window": True, "streaming": True,
    }  # fmt: skip
    if src.get("abc"):  # a cover or an edited score: tempo, key and metre come from it
        options["score"] = src["abc"]
    with tempfile.TemporaryDirectory(prefix="acemusic-") as tmp:
        session = _run(ctx, model, {"options": options, "seed": seed}, Path(tmp))
        return {"audio": _audio(ctx, session)}


def retake(ctx, params: dict, inputs: dict) -> dict:
    src, model, seed = params["source"], inputs["model"], inputs["seed"]
    if not src:
        raise RunError(f"{ctx.node}: an ACE Music take is required")
    with tempfile.TemporaryDirectory(prefix="acemusic-") as tmp:
        tmp = Path(tmp)
        if (path := _fetch_state(ctx, src, tmp)) is None:
            raise RunError(NOT_ACE)
        take = tmp / "src/take"
        take.mkdir(parents=True)
        with zipfile.ZipFile(path) as z:
            for name in STATE_FILES:
                (take / name).write_bytes(z.read(name))
        saved = _metadata(take / "state.npz")
        with wave.open(io.BytesIO(src["data"])) as w:  # the take's WAV: audio.f32 at 16 bits
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2)
        if len(pcm) != saved["committed"]:
            raise RunError(f"{ctx.node}: the take's sound does not match its Retake state")
        (take / "audio.f32").write_bytes((pcm.astype("<f4") / 32767).tobytes())
        fork = {"root": str(take.parent), "id": take.name}
        if params["keep_bars"]:
            abc = (saved.get("state") or {}).get("abc")
            if not abc or not saved["options"].get("abc"):
                raise RunError("No score")
            fork["abc_prefix"], kept = bars_prefix(abc, params["keep_bars"])
            if kept >= bars_prefix(abc, 1 << 30)[1]:
                raise RunError("Bars past the score's end")
            log.info("%s: keeping %d bars of the score", ctx.node, kept)
        else:
            fork["seconds"] = min(params["keep_s"], len(pcm) / RATE)
        session = _run(ctx, model, {"fork": fork, "seed": seed}, tmp)
        return {"audio": _audio(ctx, session)}


def transcribe(ctx, params: dict, inputs: dict) -> dict:
    """ace-music-cover's first stage: an ACE Music take's own score and lyrics, else SheetSage2's score of the Source
    (melody and chords, as upstream's covers flow), in YuE2 Cover's child on envs/sheetsage."""
    src, model = params["source"], inputs["model"]
    if not src:
        raise RunError(f"{ctx.node}: a song to cover is required")
    with tempfile.TemporaryDirectory(prefix="acemusic-cover-") as tmp:
        tmp = Path(tmp)
        if path := _fetch_state(ctx, src, tmp):
            saved = _saved(path)
            if abc := (saved.get("state") or {}).get("abc"):
                log.info("%s: the take's own score", ctx.node)
                return {"source": {"abc": abc, "caption": "", "lyrics": saved["options"].get("lyrics", "")}}
        folder = model.folder("covers")
        mert = folder / "MERT-v2-FullSong"
        if not (folder / "model.safetensors").is_file() or not (mert / "model.safetensors").is_file():
            raise RunError(f"{ctx.node}: Covers not downloaded: Models")
        if not SHEETSAGE.is_file():
            raise RunError(f"{ctx.node}: Covers are not set up: make -C runner_service sheetsage")
        (tmp / "source").write_bytes(src["data"])
        try:  # the runner's ffmpeg decodes it; SheetSage2 reads a WAV
            media.ffmpeg(["-protocol_whitelist", "file", "-i", str(tmp / "source"), "-map", "0:a:0", "-t",
                          str(COVER_MAX_S), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(tmp / "in.wav")])  # fmt: skip
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take's sound cannot be read ({e})") from None
        job = {"sheetsage": str(folder), "mert": str(mert), "audio": str(tmp / "in.wav"), "out": str(tmp),
               "melody_only": False, "threads": 4}  # fmt: skip
        (tmp / "job.json").write_text(json.dumps(job))
        path = os.pathsep.join(x for x in (str(Path(media.FFMPEG).parent) if media.FFMPEG else "",
                                           os.environ.get("PATH", "")) if x)  # fmt: skip
        child.run(ctx, [str(SHEETSAGE), "-I", str(TRANSCRIBE), str(tmp / "job.json")], cwd=tmp, name="sheetsage",
                  phases=TRANSCRIBE_PHASES, idle_s=900, env={"PATH": path})  # fmt: skip
        abc = (tmp / "score.abc").read_text(encoding="utf-8")
    log.info("%s: %d characters of score (SheetSage2)", ctx.node, len(abc))
    return {"source": {"abc": abc, "caption": "", "lyrics": ""}}


def score(ctx, params: dict, inputs: dict) -> dict:
    """ace-music-score's first stage: the edited ABC checked with upstream's checker before anything starts (a short
    reason: "Bar 12: 5 beats"), handed on with the Source take's own description and lyrics."""
    from packs.yue2.vendor.abc_tools import parse_abc

    abc = params["abc"]
    if not abc.strip():
        raise RunError("Score empty")
    try:
        parse_abc(abc.rstrip())
    except ValueError as e:
        raise RunError(reason(str(e))) from None
    options = {}
    with tempfile.TemporaryDirectory(prefix="acemusic-score-") as tmp:
        if path := _fetch_state(ctx, params["source"], Path(tmp)):
            options = _saved(path).get("options") or {}
    return {"source": {"abc": abc, "caption": options.get("caption", ""), "lyrics": options.get("lyrics", "")}}
