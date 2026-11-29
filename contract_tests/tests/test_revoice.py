"""Revoice (API 1.122, contracts/README.md "Revoice"; plan 47) on the fake stack: the scan of a video take
(echo-revoice-scan) kept on the take and answered again without a new run, its speakers and signed stems; the revoice
run (echo-revoice) with a take's voice and the clone tick, its take titled after the original, its parents and its
report; an audio take's revoice-audio run; the refusals; a revoice workflow is never a take's use."""

import io
import json
import wave

from helpers import STUDIO, new_session, ok, start_run, upload, wait_run

VIDEO = {"video.steps": 1, "video.delay_ms": 0, "prompt.text": "two speakers", "canvas.width": 1024,
         "canvas.height": 576, "duration.frames": 49}  # fmt: skip


def wav(seconds: float = 4.0) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(16000)
        w.writeframes(bytes(int(32000 * seconds)))
    return buf.getvalue()


def scanned(api, take_id: str) -> dict:
    scan = ok(api.post(f"{STUDIO}/takes/{take_id}/speakers", json={}), 202)
    assert scan["state"] in ("scanning", "ready"), scan
    run = wait_run(api, scan["run_id"])
    assert run["status"] == "succeeded", run.get("error")
    return ok(api.get(f"{STUDIO}/takes/{take_id}/speakers"))


def test_scan_then_revoice_a_video_take(api, anon):
    session = new_session(api, "Contract revoice")
    made = wait_run(api, start_run(api, session["id"], VIDEO, "echo-video")["id"])
    video = made["outputs"][0]["take_id"]
    scan = scanned(api, video)
    assert (
        scan["state"] == "ready" and scan["separator"] == "htdemucs" and scan["max_speakers"] == 0
    )
    assert [s["id"] for s in scan["speakers"]] == ["S1", "S2"] and scan["speakers"][0][
        "label"
    ] == "Speaker 1"
    assert scan["stems"]["dialogue_url"] and scan["stems"]["background_url"]
    again = ok(api.post(f"{STUDIO}/takes/{video}/speakers", json={}), 202)  # kept: no new run
    assert again["run_id"] == scan["run_id"] and again["state"] == "ready"
    one = ok(
        api.post(f"{STUDIO}/takes/{video}/speakers", json={"max_speakers": 1}), 202
    )  # a hint scans again
    assert one["run_id"] != scan["run_id"]
    wait_run(api, one["run_id"])
    # the newest scan is the take's (one per separator: the hint's replaces it), so its speakers are the ones to pick
    assert [s["id"] for s in ok(api.get(f"{STUDIO}/takes/{video}/speakers"))["speakers"]] == ["S1"]

    voice = upload(api, anon, wav(), "voice.wav", content_type="audio/wav", duration_s=4.0)
    s1 = {"id": "S1", "target": {"take_id": voice["id"], "in": 0.5, "out": 3.5}}
    body = {
        "consent": True,
        "background_db": -3,
        "speakers": [s1, {"id": "S2", "target": {"keep": True}}],
    }
    r = api.post(f"{STUDIO}/takes/{video}/revoice", json=body)
    assert (
        r.status_code == 422 and r.json()["detail"] == "unknown speaker S2"
    )  # S2 was the older scan's
    body["speakers"] = [s1]
    run = ok(api.post(f"{STUDIO}/takes/{video}/revoice", json=body), 202)
    assert run["workflow_id"] == "echo-revoice" and run["session_id"] == session["id"]
    rows = run["inputs"]["revoice.spans"]
    assert [r["speaker"] for r in rows] == ["S1"] and rows[0]["target"] == {
        "take_id": voice["id"],
        "in": 0.5,
        "out": 3.5,
    }
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done.get("error")
    report = json.loads(done["resolved"]["texts"]["revoice.report"])
    assert report["timing"] == "exact" and report["speakers"] == [{"speaker": "S1", "match": 0.8}]
    take = ok(api.get(f"{STUDIO}/takes/{done['outputs'][0]['take_id']}"))
    original = ok(api.get(f"{STUDIO}/takes/{video}"))
    assert take["title"] == original["title"] + " · revoiced"
    assert {video, voice["id"]} <= set(take["parents"]) and take["made_with"][
        "workflow_id"
    ] == "echo-revoice"
    uses = ok(api.get(f"{STUDIO}/takes/{video}/uses"))["uses"]
    assert all("revoice" not in u["workflow_id"] for u in uses), uses


def test_revoice_an_audio_take(api, anon):
    new_session(api, "Contract revoice")  # an upload has no session: the caller's newest
    take = upload(api, anon, wav(), "line.wav", content_type="audio/wav", duration_s=4.0)
    scanned(api, take["id"])
    body = {
        "background_db": 3,
        "speakers": [{"id": "S1", "target": {"keep": True}}],
    }  # the background alone
    run = ok(api.post(f"{STUDIO}/takes/{take['id']}/revoice", json=body), 202)
    assert run["workflow_id"] == "echo-revoice-audio" and run["inputs"]["revoice.spans"] == []
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done.get("error")
    assert ok(api.get(f"{STUDIO}/takes/{done['outputs'][0]['take_id']}"))["kind"] == "audio"


def test_revoice_refusals(api, api_b, anon):
    new_session(api, "Contract revoice")
    take = upload(api, anon, wav(), "line.wav", content_type="audio/wav", duration_s=4.0)
    path = f"{STUDIO}/takes/{take['id']}"
    assert ok(api.get(f"{path}/speakers"))["state"] == "none"
    keep = {"speakers": [{"id": "S1", "target": {"keep": True}}]}
    r = api.post(f"{path}/revoice", json=keep)
    assert r.status_code == 409 and r.json()["detail"] == "find the speakers first"
    scanned(api, take["id"])
    assert api_b.post(f"{path}/speakers", json={}).status_code == 404  # another user's take
    assert api_b.get(f"{path}/speakers").status_code == 404
    assert api.post(f"{STUDIO}/takes/not-a-uuid/speakers", json={}).status_code == 404
    for body, detail in [
        (keep, "Nothing to change"),
        ({"speakers": [{"id": "S7", "target": {"keep": True}}]}, "unknown speaker S7"),
        ({"speakers": [{"id": "S1", "target": {"take_id": take["id"]}}]},
         "a voice from a take needs your OK that you have the right to use it"),
        ({"speakers": [{"id": "S1", "target": {"keep": True}}], "nope": 1}, "unknown field nope"),
        ({"speakers": [{"id": "S1", "target": {}}]}, "speaker S1: target must be one of voice_id, take_id or keep"),
    ]:  # fmt: skip
        r = api.post(f"{path}/revoice", json=body)
        assert r.status_code == 422 and r.json()["detail"] == detail, (body, r.text)
    r = api.post(f"{path}/speakers", json={"max_speakers": 9})
    assert r.status_code == 422 and r.json()["detail"] == "max_speakers must be 0-8"
