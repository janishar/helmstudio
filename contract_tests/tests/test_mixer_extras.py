"""Mixer extras (API 1.174, alpha.18 row 9, plan 85; contracts/README.md "Mixer: stretch, sidechain and record"):
through Kong, a new user's mix of two uploaded WAVs: a clip stretched (its stretch version made by the runner's
pedalboard), a compressor keyed by the other track, the refusals, the render of both, Delete unused and another
user's 404s. Skipped when no live env runs stretch jobs."""

import pytest
from conftest import headers, make_client
from helpers import STUDIO, ok, wait_for
from test_music_sound import upload_audio
from test_timeline import wait_job

MIXES = f"{STUDIO}/mixer/mixes"


@pytest.fixture(scope="module")
def mixer(new_user):
    with make_client(headers(new_user("mix-extras")["access_token"])) as c:
        yield c


def test_stretch_key_and_render(mixer, anon, api_b):
    bass, kick = upload_audio(mixer, anon, 2.0, "music"), upload_audio(mixer, anon, 2.0, "music")
    mix = ok(mixer.post(MIXES, json={"name": "Extras", "takes": [bass["id"], kick["id"]]}), 201)
    url = f"{MIXES}/{mix['id']}"
    clip = mix["doc"]["tracks"][0]["clips"][0]["id"]

    # refusals: a key on itself, an unknown key; ratio out of range
    for ops in (
        [{"op": "compressor", "track": "t1", "set": {"key": "t1"}}],
        [{"op": "compressor", "track": "t1", "set": {"key": "zz"}}],
        [{"op": "clip", "id": clip, "set": {"stretch": {"ratio": 3}}}],
    ):
        ok(mixer.post(f"{url}/edits", json={"base_revision": 1, "ops": ops}), 422)

    ops = [
        {"op": "clip", "id": clip, "set": {"stretch": {"ratio": 1.5, "semitones": 2}}},
        {"op": "compressor", "track": "t1", "set": {"key": "t2"}},
    ]
    tried = ok(mixer.post(f"{url}/edits", json={"base_revision": 1, "ops": ops, "dry_run": True}))
    assert any("renders a stretch" in w for w in tried["warnings"]), tried["warnings"]
    done = ok(mixer.post(f"{url}/edits", json={"base_revision": 1, "ops": ops}))
    m = done["mix"]
    c = m["doc"]["tracks"][0]["clips"][0]
    assert c["stretch"] == {"ratio": 1.5, "semitones": 2, "formants": c["stretch"]["formants"]}
    assert m["doc"]["tracks"][0]["compressor"]["key"] == "t2"
    assert abs(m["duration_s"] - 3.0) < 0.01, m["duration_s"]
    [st] = m["stretches"]
    if st["state"] == "failed" and st.get("error", "").startswith("No runner can stretch"):
        pytest.skip("no live env runs stretch jobs")
    assert st["take_id"] == bass["id"]

    # two strips keying each other is a loop
    loop = [{"op": "compressor", "track": "t2", "set": {"key": "t1"}}]
    assert (
        "loop"
        in ok(mixer.post(f"{url}/edits", json={"base_revision": 2, "ops": loop}), 422)["detail"]
    )

    ready = wait_for(
        lambda: (s := ok(mixer.get(url))["stretches"][0])["state"] != "running" and s,
        timeout=120,
        what="the stretch version",
    )
    assert ready["state"] == "ready", ready
    version = ok(mixer.get(f"{STUDIO}/takes/{ready['version_id']}"))
    assert version["stretch_of"] == bass["id"] and version["stretch"]["ratio"] == 1.5
    assert abs(version["audio"]["duration_s"] - 3.0) < 0.01
    listed = ok(mixer.get(f"{STUDIO}/takes", params={"limit": 100}))["items"]
    assert ready["version_id"] not in [t["id"] for t in listed]  # hidden from the Gallery

    # the Retry route answers the ready one; another user's mix is 404
    assert ok(mixer.post(f"{url}/stretch", json={"clip": clip}), 202)["state"] == "ready"
    ok(api_b.post(f"{url}/stretch", json={"clip": clip}), 404)

    job = ok(mixer.post(f"{url}/render", json={"revision": 2, "mode": "mix"}), 202)
    rendered = wait_job(mixer, job["id"])
    assert rendered["status"] == "succeeded", rendered

    # the clip back to none: its version is unused
    ok(
        mixer.post(
            f"{url}/edits",
            json={
                "base_revision": 2,
                "ops": [{"op": "clip", "id": clip, "set": {"stretch": None}}],
            },
        )
    )
    ok(api_b.delete(f"{STUDIO}/takes/{bass['id']}/stretches", params={"unused": "true"}), 404)
    ok(mixer.delete(f"{STUDIO}/takes/{bass['id']}/stretches"), 422)
    gone = ok(mixer.delete(f"{STUDIO}/takes/{bass['id']}/stretches", params={"unused": "true"}))
    assert gone["deleted"] == 1 and gone["bytes"] > 0
