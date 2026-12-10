"""Mix jobs (API 1.149, contracts/README.md "Mixer: render") on tones ffmpeg makes here: a master with a reference
match and a loudness target (its WAV within a dB of the target), a stems ZIP and a send's WAVs; the reference match
on a synthetic tilt. No NATS, no S3. Skipped without ffmpeg."""

import copy
import io
import json
import subprocess
import wave
import zipfile

import pytest
from conftest import CONTRACTS, FakeStore
from test_media import run

from core import media, mixmatch
from messaging import media as media_jobs
from messaging import schemas

pytestmark = pytest.mark.skipif(media.detect() is None, reason="needs ffmpeg >= 6 with libx264")

BASE = json.loads((CONTRACTS / "fixtures/messages/cmd.media.job.valid.json").read_text())
U = f"u/{BASE['owner_id']}/"
PREFIX = f"{U}mixes/{BASE['job_id']}/"
HEAD = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-nostats"]
TAIL = ["-map", "[out]", "-map_metadata", "-1", "-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2", "-f", "wav", "{out}"]
CLIP = "atrim=end=2,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo"


def tone(src: str) -> bytes:
    return subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", src, "-c:a", "pcm_s16le", "-f", "wav", "-"],
                          capture_output=True, check=True).stdout  # fmt: skip


def mix_command(mode: str, outputs: list[dict], **extra) -> dict:
    cmd = copy.deepcopy(BASE)
    cmd["data"] = {"kind": "mix", "output_prefix": PREFIX,
                   "inputs": [{"key": f"{U}a.wav", "kind": "audio"}, {"key": f"{U}b.wav", "kind": "audio"}],
                   "mix": {"mix_id": BASE["job_id"], "revision": 3, "mode": mode, "seconds": 2, "sample_rate": 48000,
                           "outputs": outputs} | extra}  # fmt: skip
    assert schemas.message_errors(cmd) == []
    return cmd


def store() -> FakeStore:
    s = FakeStore()
    s.objects[f"{U}a.wav"] = (tone("sine=f=220:d=2:r=44100"), "audio/wav")
    s.objects[f"{U}b.wav"] = (tone("anoisesrc=d=3:c=pink:r=48000:a=0.2"), "audio/wav")
    return s


def loudness(data: bytes) -> float:
    err = subprocess.run(["ffmpeg", "-hide_banner", "-i", "-", "-af", "ebur128", "-f", "null", "-"], input=data,
                         capture_output=True, check=True).stderr.decode()  # fmt: skip
    return float(err.rsplit("I:", 1)[1].split("LUFS")[0])


async def test_a_master_matches_the_reference_and_reaches_its_target(monkeypatch):
    """Both tones summed, {match} from the reference (input 1) and {loudness} to -16 LUFS: mix.wav, 48 kHz stereo,
    2 s, within a dB of the target; API 1.163 its progress over its three passes (match, loudness, output: 6 s)."""
    monkeypatch.setattr(media_jobs, "PROGRESS", 0.0)
    monkeypatch.setattr(media_jobs, "POLL", 0.001)
    graph = (f"[0:a:0]{CLIP}[a];[1:a:0]{CLIP}[b];[a][b]amix=inputs=2:normalize=0,{{match}},{{loudness}},"
             "alimiter=limit=0.891251:level=false:latency=true,atrim=end_sample=96000[out]")  # fmt: skip
    s = store()
    out = [{"name": "mix", "args": [*HEAD, "-i", "{in:0}", "-i", "{in:1}", "-filter_complex", graph, *TAIL]}]
    events = await run(mix_command("master", out, loudness={"lufs": -16}, match={"reference": 1, "strength": 0.7}), s)
    d = events[-1]["data"]
    progress = [(e["data"]["frames"], e["data"]["total"]) for e in events if e["type"] == "evt.media.progress"]
    # a 2 s render may end before a look at ffmpeg: whatever came counts up to the passes' 6 s
    frames = [f for f, t in progress if t == 6]
    assert len(frames) == len(progress) and frames == sorted(set(frames)) and all(0 <= f <= 6 for f in frames)
    assert (
        media_jobs._passes(
            mix_command("master", out, loudness={"lufs": -16}, match={"reference": 1, "strength": 1})["data"]["mix"]
        )(out[0])
        == 3
    )
    assert d["status"] == "succeeded", d
    r = d["result"]
    assert r["key"] == f"{PREFIX}mix.wav" and abs(r["seconds"] - 2) < 0.01 and r["bytes"] > 0
    body = s.objects[r["key"]][0]
    with wave.open(io.BytesIO(body)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getnframes()) == (48000, 2, 96000)
    assert abs(loudness(body) + 16) < 1.0


async def test_stems_zip_each_output_and_a_send_uploads_each():
    """stems: stems.zip of <name>.wav; send: <i>.wav per output with its length."""
    outs = [{"name": f"{i + 1} Part", "args": [*HEAD, "-i", f"{{in:{i}}}", "-filter_complex",
                                               f"[0:a:0]{CLIP},atrim=end_sample=96000[out]", *TAIL]} for i in range(2)]  # fmt: skip
    s = store()
    r = (await run(mix_command("stems", outs), s))[-1]["data"]["result"]
    assert r["key"] == f"{PREFIX}stems.zip"
    with zipfile.ZipFile(io.BytesIO(s.objects[r["key"]][0])) as z:
        assert z.namelist() == ["1 Part.wav", "2 Part.wav"]
    r = (await run(mix_command("send", outs), s))[-1]["data"]["result"]
    assert [x["key"] for x in r["stems"]] == [f"{PREFIX}0.wav", f"{PREFIX}1.wav"]
    assert all(abs(x["seconds"] - 2) < 0.01 for x in r["stems"])


async def test_an_output_off_its_length_fails_verify():
    outs = [
        {"name": "mix", "args": [*HEAD, "-i", "{in:0}", "-filter_complex", f"[0:a:0]{CLIP},atrim=end=1[out]", *TAIL]}
    ]
    d = (await run(mix_command("mix", outs), store()))[-1]["data"]
    assert d["status"] == "failed" and d["failure"]["class"] == "verify"


def test_the_match_lifts_what_the_reference_has_more_of(tmp_path):
    """A white-noise mix against a brighter (+6 dB shelf above 2 kHz) and wider reference: the curve rises at the top
    (clamped, times the strength) over the flat lows, and the side level goes up."""
    noise = "anoisesrc=d=5:c=white:r=48000:a=0.1:seed=1"
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", noise, "-af", "pan=stereo|c0=0.9*c0|c1=0.8*c0",
                    "-c:a", "pcm_s16le", str(tmp_path / "mix.wav")], check=True)  # fmt: skip
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", noise, "-f", "lavfi", "-i",
                    "anoisesrc=d=5:c=white:r=48000:a=0.03:seed=2", "-filter_complex",
                    ("[0:a]highshelf=f=2000:t=s:w=1:g=6[a];[a][1:a]join=inputs=2:channel_layout=stereo,"
                    "pan=stereo|c0=c0+c1|c1=c0-c1"), "-c:a", "pcm_s16le", str(tmp_path / "ref.wav")], check=True)  # fmt: skip
    (mb, ms), (rb, rs) = mixmatch.analyse(tmp_path / "mix.wav"), mixmatch.analyse(tmp_path / "ref.wav")
    gains = dict(mixmatch.curve(mb, rb, 1.0))
    assert gains[8000.0] - gains[500.0] > 4 and abs(gains[500.0] - gains[250.0]) < 1
    assert max(abs(g) for g in gains.values()) <= 9
    assert dict(mixmatch.curve(mb, rb, 0.5))[8000.0] == pytest.approx(gains[8000.0] / 2, abs=0.01)
    assert mixmatch.width(ms, rs, 1.0) > 1.5 and mixmatch.width(None, rs, 1.0) == 1.0
    text = mixmatch.filters(tmp_path / "mix.wav", tmp_path / "ref.wav", 0.7)
    assert text.startswith("firequalizer=gain_entry='entry(24.8,") and ",stereotools=slev=" in text
