"""API 1.174 (contracts/README.md, Mixer: stretch): the stretch media job: pedalboard's time_stretch on a take, written
as FLAC 24-bit, the length ratio × the input's within 1 ms. No NATS, no S3."""

import copy
import io
import json
import wave

import numpy as np
import pytest
from conftest import CONTRACTS, FakeKV, FakeStore
from pedalboard.io import AudioFile
from test_media import run

from core import media
from messaging import schemas

pytestmark = pytest.mark.skipif(media.detect() is None, reason="needs ffmpeg >= 6 with libx264")

BASE = json.loads((CONTRACTS / "fixtures/messages/cmd.media.job.valid.json").read_text())
U = f"u/{BASE['owner_id']}/"
PREFIX = f"{U}stretches/{BASE['job_id']}/"
RATE = 48000


def sine(channels: int, seconds: float = 2, hz: int = 440) -> bytes:
    t = np.arange(round(RATE * seconds)) / RATE
    x = (0.5 * np.sin(2 * np.pi * hz * t) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels), w.setsampwidth(2), w.setframerate(RATE)
        w.writeframes(np.repeat(x[:, None], channels, axis=1).tobytes())
    return buf.getvalue()


def command(ratio: float = 1.0, semitones: float = 0, formants: bool = False) -> dict:
    cmd = copy.deepcopy(BASE)
    cmd["data"] = {"kind": "stretch", "output_prefix": PREFIX, "inputs": [{"key": f"{U}a.wav", "kind": "audio"}],
                   "stretch": {"ratio": ratio, "semitones": semitones, "formants": formants}}  # fmt: skip
    assert schemas.message_errors(cmd) == []
    return cmd


async def stretched(wav: bytes, **kw) -> tuple[dict, bytes]:
    store = FakeStore()
    store.objects[f"{U}a.wav"] = (wav, "audio/wav")
    events = await run(command(**kw), store)
    end = events[-1]["data"]
    assert end["status"] == "succeeded", end
    last = [e["data"] for e in events if e["type"] == "evt.media.progress"][-1]
    assert (last["frames"], last["total"]) == (3, 3)
    return end["result"], store.objects[PREFIX + "stretch.flac"][0]


def read(flac: bytes, tmp_path) -> tuple[np.ndarray, AudioFile]:
    p = tmp_path / "o.flac"
    p.write_bytes(flac)
    with AudioFile(str(p)) as f:
        return f.read(f.frames), f.file_dtype


@pytest.mark.parametrize("ratio", [1.2, 0.5])
async def test_the_length_is_the_inputs_times_the_ratio_within_a_millisecond(ratio, tmp_path):
    r, flac = await stretched(sine(2), ratio=ratio)
    x, dtype = read(flac, tmp_path)
    assert abs(x.shape[1] - 2 * RATE * ratio) <= RATE / 1000
    assert r["key"] == PREFIX + "stretch.flac" and r["bytes"] == len(flac) and abs(r["seconds"] - 2 * ratio) < 0.001
    assert flac[:4] == b"fLaC" and dtype == "int24"


async def test_plus_twelve_semitones_doubles_the_pitch(tmp_path):
    _, flac = await stretched(sine(1), semitones=12, formants=True)
    x, _ = read(flac, tmp_path)
    peak = np.abs(np.fft.rfft(x[0])).argmax() * RATE / x.shape[1]
    assert abs(peak - 880) < 5


@pytest.mark.parametrize("channels", [1, 2])
async def test_the_channels_are_kept(channels, tmp_path):
    _, flac = await stretched(sine(channels, 1), ratio=1.5)
    assert read(flac, tmp_path)[0].shape[0] == channels


async def test_a_cancel_before_the_start_cancels_the_job():
    store, kv = FakeStore(), FakeKV()
    store.objects[f"{U}a.wav"] = (sine(1, 1), "audio/wav")
    await kv.put(BASE["job_id"], b"x")
    events = await run(command(1.2), store, kv=kv)
    assert events[-1]["data"]["status"] == "cancelled" and PREFIX + "stretch.flac" not in store.objects


def test_an_output_prefix_that_is_not_the_jobs_stretches_folder_is_refused():
    for prefix in (
        f"{U}mixes/{BASE['job_id']}/",
        f"{U}stretches/other/",
        "u/bbbbbbbb-0000-4000-8000-000000000009/stretches/" + BASE["job_id"] + "/",
    ):
        cmd = command(1.2)
        cmd["data"]["output_prefix"] = prefix
        assert schemas.message_errors(cmd) != []


def test_detect_reports_stretch_when_pedalboard_imports():
    assert media.detect()["stretch"] is True and media.stretch() == {"stretch": True}
