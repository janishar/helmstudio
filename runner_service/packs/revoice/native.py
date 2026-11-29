"""Stage functions of the revoice pack (runtime native; plan 47, contracts/README.md "Revoice"): the models run in a
child Python process of their own (child/revoice.py, core.child.run) on the runner's interpreter, whose venv carries
the revoice extra (runner_service/pyproject.toml); setup fetches Seed-VC's pinned commit on first use (the owner's fork,
then upstream; GPL-3.0, so it is never imported here). Nothing stays resident after a run.

scan: the take's sound (48 kHz stereo) → the child separates it (htdemucs) and finds the speakers (DiariZen); its
JSON is the answer, with the two stems uploaded as AAC under u/<owner>/revoice/<source hash>/<separator>/ for the
dialog to play. The stems also stay in the work folder (per owner, take file and separator) for the revoice run.

revoice: each span's target clip (its in..out, 44.1 kHz mono) and the source's sound → the child converts the spans
(Seed-VC v2, timbre only), keeps the original dialogue everywhere else and mixes the background at its level; a
video's picture is copied with the new sound (core.media.mux). The report (Text, resolved.texts `revoice.report`)
holds the notes, the timing and each speaker's voice match."""

import hashlib
import importlib.util
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image

import config
from core import ask as asks
from core import child, media
from core.graph import RunError

log = logging.getLogger(__name__)

PACK = Path(__file__).resolve().parent
CHILD = PACK / "child/revoice.py"
SEEDVC_REV = "51383efd921027683c89e5348211d93ff12ac2a8"
# the owner's fork first (upstream is archived), then upstream; the commit is the check (git verifies every object
# by its hash; GitHub's generated tarballs are not byte-stable, so no tarball SHA-256)
SEEDVC_URLS = ("https://github.com/janishar/seed-vc.git", "https://github.com/Plachtaa/seed-vc.git")
OK = ".commit-ok"  # marks a whole checkout of SEEDVC_REV
SR = 48000
IDLE_S = 300  # the child's own limit between progress lines: a first load from a slow drive, a piece on CPU
KEEP_DAYS = 7  # work folders (stems) unused this long are swept at the next scan
# the component → the child's models key (its folder)
FOLDERS = {"htdemucs": "htdemucs", "diarizen": "diarizen", "wespeaker": "wespeaker", "seedvc": "seedvc",
           "astral": "astral", "campplus": "campplus", "bigvgan": "bigvgan", "hubert": "hubert",
           "whisper_tokenizer": "whisper_tokenizer"}  # fmt: skip
EXTRA_MODULES = ("demucs", "diarizen", "pyannote.audio", "hydra", "pydub", "audioop")  # the revoice extra
PHASES = {"separate": ("separating", "separate"), "diarize": ("finding speakers", "diarize"),
          "convert": ("converting", "convert"), "mix": ("mixing", "mix")}  # fmt: skip


def home() -> Path:
    return Path(os.environ.get("REVOICE_HOME") or config.CACHE / "revoice").expanduser()


def python() -> Path:
    """The runner's own interpreter: the child needs the runner_service venv synced with the revoice extra."""
    return Path(sys.executable)


def seedvc_src() -> Path:
    return home() / f"src/seed-vc-{SEEDVC_REV}"


def has_extra() -> bool:
    try:  # find_spec("pyannote.audio") raises, not None, when pyannote itself is missing
        return all(importlib.util.find_spec(m) for m in EXTRA_MODULES)
    except ModuleNotFoundError:
        return False


def ready() -> bool:
    return has_extra() and (seedvc_src() / OK).exists()


def git(*args: str, cwd: Path) -> str:
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=600, check=False)
    if r.returncode:
        raise OSError((r.stderr.strip().splitlines() or [f"git {args[0]} failed"])[-1])
    return r.stdout.strip()


def fetch_seedvc(dest: Path, urls=SEEDVC_URLS, rev: str = SEEDVC_REV) -> None:
    """Seed-VC at commit rev into dest: from each of urls in turn, `git fetch --depth 1 <url> <rev>`, kept only when
    HEAD is exactly rev (no .git kept; dest/OK marks it whole). None gives it: RunError naming each one's reason."""
    if not shutil.which("git"):
        raise RunError("Revoice's setup needs git to fetch Seed-VC (on a Mac: xcode-select --install)")
    dest.parent.mkdir(parents=True, exist_ok=True)
    why = []
    for url in urls:
        with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".get-") as tmp:
            tmp = Path(tmp)
            try:
                git("init", "-q", cwd=tmp)
                git("fetch", "-q", "--depth", "1", url, rev, cwd=tmp)
                git("-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD", cwd=tmp)
                head = git("rev-parse", "HEAD", cwd=tmp)
            except OSError as e:
                why.append(f"{url}: {e}")
                continue
            if head != rev:
                why.append(f"{url}: gave commit {head}, not {rev}")
                continue
            shutil.rmtree(tmp / ".git")
            shutil.rmtree(dest, ignore_errors=True)
            tmp.rename(dest)
            tmp.mkdir()  # for the context's own cleanup
        (dest / OK).touch()
        return
    raise RunError(f"Revoice's setup could not fetch Seed-VC at {rev[:12]}: " + "; ".join(why))


def setup() -> None:
    """Fetch Seed-VC when missing (decided by the owner: on first use, not shipped). The models' packages are the
    runner's revoice extra, not installed here: a runner without them is refused with the fix."""
    if not has_extra():
        raise RunError("Revoice is not installed: uv sync --extra torch --extra revoice (runner_service)")
    if not (seedvc_src() / OK).exists():
        fetch_seedvc(seedvc_src())


def ensure(ctx) -> None:
    if not ready():
        ctx.progress(1, 1, "setting up Revoice (first use)")
        try:
            setup()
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
        if not 0 <= s["start"] < min(s["end"], seconds):  # an end past the take is held to it, as studio does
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
    print(f"revoice: the runner's venv has the extra, seed-vc {seedvc_src()}")
