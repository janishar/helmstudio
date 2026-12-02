"""Audio downloads (API 1.131; contracts/README.md "Audio downloads"): POST /takes/{take_id}/file with {format}. A
WAV take as wav is 200 with its own file; as mp3 it is 202 with a media job of kind audio, which the fake runner's
media worker converts (320 kbps MP3), then 200 with the converted file, answered again without a new job; an MP3
upload as wav is converted too. 422 for a take that is not audio or a format not mp3 or wav, 404 for a take nobody
has. Fake mode, no GPU."""

import pytest
from helpers import NO_SUCH_ID, STUDIO, new_session, ok, upload
from test_timeline import video_inputs, wait_job
from test_video_source import VIDEO, made, wav, wav_bytes


def file(client, take: str, fmt: str):
    return client.post(f"{STUDIO}/takes/{take}/file", json={"format": fmt})


@pytest.fixture(scope="module")
def take(api, anon) -> dict:
    t = wav(api, anon, seconds=1.0)
    ok(api.patch(f"{STUDIO}/takes/{t['id']}", json={"title": "Night: song"}))
    return t


def test_a_wav_take_as_wav_is_its_own_file(api, take):
    out = ok(file(api, take["id"], "wav"))
    assert out["name"] == "Night- song.wav" and "job" not in out, out
    r = api.get(out["url"])
    assert r.status_code == 200 and r.content == wav_bytes(1.0)


def test_as_mp3_a_job_converts_it_then_the_file_is_answered(api, take):
    first = ok(file(api, take["id"], "mp3"), 202)
    job = first["job"]
    assert first["name"] == "Night- song.mp3" and "url" not in first
    assert (job["kind"], job["format"], job["source_take_id"]) == ("audio", "mp3", take["id"]), job
    end = wait_job(api, job["id"])
    assert end["status"] == "succeeded" and end["take_id"] is None, end
    out = ok(file(api, take["id"], "mp3"))
    assert out["url"].split("?")[0].endswith(f"/audio/{job['id']}/audio.mp3"), out
    body = api.get(out["url"]).content
    assert body[:3] == b"ID3" or body[:2] in (b"\xff\xfb", b"\xff\xf3"), body[:8]
    assert ok(file(api, take["id"], "mp3"))["url"].split("?")[0] == out["url"].split("?")[0]
    take["mp3"] = body


def test_an_mp3_upload_as_wav_is_converted(api, anon, take):
    mp3 = upload(api, anon, take["mp3"], "tune.mp3", content_type="audio/mpeg", duration_s=1.0)
    assert "url" in ok(file(api, mp3["id"], "mp3"))
    end = wait_job(api, ok(file(api, mp3["id"], "wav"), 202)["job"]["id"])
    assert end["status"] == "succeeded", end
    body = api.get(ok(file(api, mp3["id"], "wav"))["url"]).content
    assert body[:4] == b"RIFF" and body[8:12] == b"WAVE"


def test_refusals(api, take):
    video = made(
        api, new_session(api, "Contract audio file")["id"], VIDEO, video_inputs(text="a fox")
    )
    assert ok(file(api, video["id"], "mp3"), 422)["detail"] == f"take {video['id']} is not audio"
    assert ok(file(api, take["id"], "flac"), 422)["detail"] == "format must be mp3 or wav"
    assert file(api, NO_SUCH_ID, "mp3").status_code == 404
    assert file(api, "not-an-id", "mp3").status_code == 404
