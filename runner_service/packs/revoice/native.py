"""Stage functions of the revoice pack (runtime native; plan 47, contracts/README.md "Revoice"): the models run in a
child Python process of their own (child/revoice.py, core.child.run), in the venv envs/revoice built on first use
(setup: `uv sync --frozen` into RUNNER_CACHE/revoice/venv and Seed-VC's pinned source fetched and checked by
SHA-256; GPL-3.0, so it is never imported here). Nothing stays resident after a run.

scan: the take's sound (48 kHz stereo) → the child separates it (htdemucs) and finds the speakers (DiariZen); its
JSON is the answer, with the two stems uploaded as AAC under u/<owner>/revoice/<source hash>/<separator>/ for the
dialog to play. The stems also stay in the work folder (per owner, take file and separator) for the revoice run.

revoice: each span's target clip (its in..out, 44.1 kHz mono) and the source's sound → the child converts the spans
(Seed-VC v2, timbre only), keeps the original dialogue everywhere else and mixes the background at its level; a
video's picture is copied with the new sound (core.media.mux). The report (Text, resolved.texts `revoice.report`)
holds the notes, the timing and each speaker's voice match."""

import hashlib
import json
import logging
import os
import shutil
import subprocess
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path

from PIL import Image

import config
from core import ask as asks
from core import child, media
from core.graph import RunError

log = logging.getLogger(__name__)

PACK = Path(__file__).resolve().parent
PROJECT = PACK.parents[1] / "envs/revoice"
CHILD = PACK / "child/revoice.py"
SEEDVC_REV = "51383efd921027683c89e5348211d93ff12ac2a8"
SEEDVC_SHA256 = "501f89707e61ed346f05e59049c413b881043ecad823049ffc14917777016a7d"
SEEDVC_URL = f"https://github.com/Plachtaa/seed-vc/archive/{SEEDVC_REV}.tar.gz"
UV_VERSION = "uv 0.13.8"
SR = 48000
IDLE_S = 300  # the child's own limit between progress lines: a first load from a slow drive, a piece on CPU
SETUP_S = 1800
KEEP_DAYS = 7  # work folders (stems) unused this long are swept at the next scan
# the component → the child's models key (its folder)
FOLDERS = {"htdemucs": "htdemucs", "diarizen": "diarizen", "wespeaker": "wespeaker", "seedvc": "seedvc",
           "astral": "astral", "campplus": "campplus", "bigvgan": "bigvgan", "hubert": "hubert",
           "whisper_tokenizer": "whisper_tokenizer"}  # fmt: skip
PHASES = {"separate": ("separating", "separate"), "diarize": ("finding speakers", "diarize"),
          "convert": ("converting", "convert"), "mix": ("mixing", "mix")}  # fmt: skip


def home() -> Path:
    return Path(os.environ.get("REVOICE_HOME") or config.CACHE / "revoice").expanduser()


def python() -> Path:
    return home() / "venv/bin/python"


def seedvc_src() -> Path:
    return home() / f"src/seed-vc-{SEEDVC_REV}"


def ready() -> bool:
    return python().exists() and (seedvc_src() / ".sha256-ok").exists()


def uv() -> list[str]:
    """uv 0.13.8 (envs/revoice's required version): `uv` when it is that one (the Mac app bundles it), else uvx."""
    for cmd in (["uv"], ["uvx", "--from", "uv==0.13.8", "uv"]):
        try:
            out = subprocess.run([*cmd, "--version"], capture_output=True, text=True, timeout=120, check=False).stdout
        except OSError:
            continue
        if out.startswith(UV_VERSION):
            return cmd
    raise RunError("Revoice is not set up and uv 0.13.8 is not found: make -C runner_service revoice")


def fetch_seedvc(dest: Path) -> None:
    """Seed-VC's source at SEEDVC_REV, checked by SHA-256, unpacked to dest (dest/.sha256-ok marks it whole)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".get-") as tmp:
        tar = Path(tmp) / "seed-vc.tar.gz"
        with urllib.request.urlopen(SEEDVC_URL, timeout=120) as r, tar.open("wb") as f:
            shutil.copyfileobj(r, f)
        if hashlib.sha256(tar.read_bytes()).hexdigest() != SEEDVC_SHA256:
            raise RunError("Revoice's setup: the Seed-VC download does not match its SHA-256: refused")
        with tarfile.open(tar) as t:
            t.extractall(tmp, filter="data")
        shutil.rmtree(dest, ignore_errors=True)
        (Path(tmp) / f"seed-vc-{SEEDVC_REV}").rename(dest)
    (dest / ".sha256-ok").touch()


def setup(check=lambda: None) -> None:
    """Build the child venv (uv sync --frozen of envs/revoice) and fetch Seed-VC, each only when missing (decided by
    the owner: built on first use, not shipped). `check` is called while uv runs (a cancel point)."""
    if not python().exists():
        env = os.environ | {"UV_PROJECT_ENVIRONMENT": str(home() / "venv")}
        p = subprocess.Popen([*uv(), "sync", "--frozen", "--no-dev", "--managed-python", "--project", str(PROJECT)],
                             env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                             start_new_session=True)  # fmt: skip
        until = time.monotonic() + SETUP_S
        try:
            while p.poll() is None:
                check()
                if time.monotonic() > until:
                    raise RunError(f"Revoice's setup did not finish within {SETUP_S // 60} minutes")
                time.sleep(0.5)
        finally:
            if p.poll() is None:
                p.kill()
        if p.returncode:
            tail = p.stderr.read().decode(errors="replace").strip().splitlines()
            raise RunError(f"Revoice's setup failed: {media.last_line(tail[-1] if tail else 'uv sync failed')}")
    if not (seedvc_src() / ".sha256-ok").exists():
        fetch_seedvc(seedvc_src())


def ensure(ctx) -> None:
    if not ready():
        ctx.progress(1, 1, "setting up Revoice (first use)")
        try:
            setup(ctx.check)
        except OSError as e:
            raise RunError(f"{ctx.node}: Revoice's setup failed ({e.strerror or e})") from None


def work_dir(owner: str, src: dict, separator: str) -> Path:
    """The folder kept per owner, take file and separator: the source's sound and the stems, reused by the next run."""
    h = hashlib.sha256(f"{owner}\n{src['key']}\n{src['etag']}".encode()).hexdigest()[:24]
    return config.CACHE / "revoice/work" / owner / h / separator


def stem_prefix(owner: str, src: dict, separator: str) -> str:
    h = hashlib.sha256(f"{src['key']}\n{src['etag']}".encode()).hexdigest()[:24]
    return f"u/{owner}/revoice/{h}/{separator}/"


def sweep(now: float | None = None) -> None:
    """Work folders not used for KEEP_DAYS go (ponytail: at each scan, no loop of its own)."""
    root, now = config.CACHE / "revoice/work", now or time.time()
    for d in root.glob("*/*") if root.exists() else []:
        if now - d.stat().st_mtime > KEEP_DAYS * 86400:
            shutil.rmtree(d, ignore_errors=True)


def sound(ctx, src: dict, work: Path) -> Path:
    """The source's sound as a 48 kHz stereo WAV in work (made once)."""
    if src["kind"] == "video" and not src.get("has_audio"):
        raise RunError(f"{ctx.node}: No sound in this take")
    out = work / "audio.wav"
    if not out.exists():
        work.mkdir(parents=True, exist_ok=True)
        tmp = work / "source"
        tmp.write_bytes(src["data"])
        try:
            media.ffmpeg(["-protocol_whitelist", "file", "-i", str(tmp), "-map", "0:a:0", "-ar", str(SR), "-ac", "2",
                          "-c:a", "pcm_f32le", str(work / "audio.part.wav")])  # fmt: skip
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take's sound cannot be read ({e})") from None
        finally:
            tmp.unlink(missing_ok=True)
        (work / "audio.part.wav").rename(out)
    os.utime(work)
    return out


def folders(model) -> dict[str, str]:
    return {key: str(model.folder(c)) for c, key in FOLDERS.items()}


def run_child(ctx, mode: str, job: dict, tmp: Path) -> None:
    f = tmp / f"{mode}.json"
    f.write_text(json.dumps(job))
    env = {"PYTORCH_ENABLE_MPS_FALLBACK": "1", "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
    child.run(ctx, [str(python()), "-I", str(CHILD), mode, str(f)], cwd=tmp, name="revoice", phases=PHASES,
              idle_s=IDLE_S, env=env)  # fmt: skip


def answer(text: str) -> asks.Answer:
    a = asks.Answer(text)
    a.record = {"tries": [{"text": text, "error": None}], "seen": [], "tokens_in": 0, "tokens_out": 0, "seconds": 0}
    return a


def scan(ctx, params: dict, inputs: dict) -> dict:
    src, sep = params["source"], params["separator"]
    ensure(ctx)
    sweep()
    work = work_dir(ctx.owner, src, sep)
    audio = sound(ctx, src, work)
    with tempfile.TemporaryDirectory(prefix="revoice-") as tmp:
        tmp = Path(tmp)
        job = {
            "audio": str(audio),
            "work": str(work),
            "separator": sep,
            "max_speakers": int(params["max_speakers"]),
            "models": folders(inputs["model"]),
            "seedvc_src": str(seedvc_src()),
            "out": str(tmp / "scan.out.json"),
        }
        run_child(ctx, "scan", job, tmp)
        out = json.loads((tmp / "scan.out.json").read_text())
        prefix, stems = stem_prefix(ctx.owner, src, sep), {}
        for name in ("dialogue", "background"):  # AAC for listening in the dialog, not kept as takes (owner)
            m4a = tmp / f"{name}.m4a"
            media.ffmpeg(["-protocol_whitelist", "file", "-i", out["stems"][name], "-c:a", "aac", "-b:a", "160k",
                          "-movflags", "+faststart", str(m4a)])  # fmt: skip
            stems[name] = prefix + f"{name}.m4a"
            ctx.put(stems[name], m4a.read_bytes(), "audio/mp4")
    out |= {"separator": sep, "stems": stems}
    return {"answer": answer(json.dumps(out))}


def spans_problem(spans: list[dict], seconds: float) -> str | None:
    """Why the spans cannot run (studio refuses the same first): each inside the take, start < end, none overlapping."""
    last = None
    for s in sorted(spans, key=lambda s: s["start"]):
        if not 0 <= s["start"] < s["end"] <= seconds + 0.001:
            return f"the span {s['start']:g}-{s['end']:g} s of {s['speaker'] or 'a speaker'} is outside the take"
        if last and s["start"] < last["end"]:
            return f"the spans of {last['speaker'] or 'a speaker'} and {s['speaker'] or 'a speaker'} overlap"
        last = s
    return None


def target_wav(ctx, t: dict, tmp: Path, k: int) -> Path:
    """A target's in..out part as a 44.1 kHz mono WAV."""
    f, out = tmp / f"target-{k}", tmp / f"target-{k}.wav"
    f.write_bytes(t["data"])
    a, b = t.get("in", 0), t.get("out", t["duration_s"])
    try:
        media.ffmpeg(["-protocol_whitelist", "file", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", str(f), "-map",
                      "0:a:0", "-ar", "44100", "-ac", "1", str(out)])  # fmt: skip
    except media.MediaError as e:
        raise RunError(f"{ctx.node}: the voice take {t['take_id']} cannot be read ({e})") from None
    return out


def video_value(mp4: Path, tmp: Path) -> dict:
    info = media.probe(mp4)
    media.frame_png(mp4, 0, tmp / "poster.png")
    media.frame_png(mp4, info["frames"] - 1, tmp / "last.png")
    with Image.open(tmp / "poster.png") as im:
        poster = im.copy()
    with Image.open(tmp / "last.png") as im:
        last = im.copy()
    num, den = (int(x) for x in info["stream"]["frame_rate"].split("/"))
    return {"mp4": mp4.read_bytes(), "poster": poster, "last": last, "frames": info["frames"], "fps": num / den,
            "has_audio": True, "stream": info["stream"]}  # fmt: skip


def revoice(ctx, params: dict, inputs: dict) -> dict:
    src, sep, spans = params["source"], params["separator"], params["spans"]
    if why := spans_problem(spans, src["duration_s"]):
        raise RunError(f"{ctx.node}.spans: {why}")
    ensure(ctx)
    work = work_dir(ctx.owner, src, sep)
    audio = sound(ctx, src, work)
    with tempfile.TemporaryDirectory(prefix="revoice-") as tmp:
        tmp = Path(tmp)
        targets: dict[tuple, Path] = {}
        rows = []
        for s in spans:
            t = s["target"]
            k = (t["take_id"], t.get("in"), t.get("out"))
            if k not in targets:
                targets[k] = target_wav(ctx, t, tmp, len(targets))
            rows.append({"speaker": s["speaker"], "start": s["start"], "end": s["end"], "target": str(targets[k])})
        job = {"audio": str(audio), "work": str(work), "separator": sep, "converter": params["converter"],
               "steps": int(params["steps"]), "background_db": float(params["background_db"]), "spans": rows,
               "models": folders(inputs["model"]), "seedvc_src": str(seedvc_src()), "out": str(tmp / "new.wav"),
               "report": str(tmp / "report.json")}  # fmt: skip
        run_child(ctx, "run", job, tmp)
        report = json.loads((tmp / "report.json").read_text())
        pcm = media.pcm((tmp / "new.wav").read_bytes(), SR, 2)
        out = {"audio": {"wav": pcm, "sample_rate": SR, "channels": 2, "duration_s": len(pcm) / 4 / SR},
               "report": json.dumps(report)}  # fmt: skip
        if src["kind"] == "video":
            mp4 = tmp / "out.mp4"
            mp4.write_bytes(media.mux(src["data"], media.wav(pcm, SR, 2)))
            out["video"] = video_value(mp4, tmp)
    return out


if __name__ == "__main__":  # make revoice
    setup()
    print(f"revoice child venv {python()}, seed-vc {seedvc_src()}")
