"""Split stems (API 1.149, plan 64 phase 6; contracts/README.md "Stems"): an uploaded song split by the fake (echo-split,
echo-split-6), each output a music take titled after the song with its stem and stem_of; the refusals; a mix made from
the stems names a track per part; helm mcp's split_stems then wait_run then create_mix. Fake mode, no GPU."""

import wave

from helpers import QUICK, STUDIO, detail, new_session, ok, wait_run
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)
from test_music_sound import upload_audio

PARTS = ["vocals", "drums", "bass", "other"]


def test_split_a_song_into_stems_and_mix_them(api, anon):
    new_session(api)  # a split runs in the take's session, else the newest
    song = upload_audio(api, anon, 2.0, "music")
    ok(api.patch(f"{STUDIO}/takes/{song['id']}", json={"title": "Hill theme"}))
    path = f"{STUDIO}/takes/{song['id']}/stems"
    run = ok(api.post(path, json={}), 202)
    assert run["workflow_id"] == "echo-split"
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done.get("error")
    ids = [o["take_id"] for o in done["outputs"]]
    assert len(ids) == 4
    for i, tid in enumerate(ids):
        t = ok(api.get(f"{STUDIO}/takes/{tid}"))
        assert t["title"] == f"Hill theme · {PARTS[i].capitalize()}" and t["sound"] == "music"
        assert t["audio"]["stem"] == PARTS[i] and t["audio"]["stem_of"] == song["id"]
    assert detail(api.post(f"{STUDIO}/takes/{ids[0]}/stems", json={}), 422) == "Already a stem"
    mix = ok(api.post(f"{STUDIO}/mixer/mixes", json={"name": "Stems", "takes": ids}), 201)
    assert [(t["name"], t.get("stem")) for t in mix["doc"]["tracks"]] == [
        (p.capitalize(), p) for p in PARTS
    ]
    assert {mix["takes"][i]["stem_of"] for i in ids} == {song["id"]}

    six = ok(api.post(path, json={"model": "bs-roformer-sw"}), 202)
    done = wait_run(api, six["id"])
    assert six["workflow_id"] == "echo-split-6" and len(done["outputs"]) == 6, done.get("error")


def test_split_refusals(api, api_b, anon):
    song = upload_audio(api, anon, 2.0, "music")
    path = f"{STUDIO}/takes/{song['id']}/stems"
    assert (
        detail(api.post(path, json={"model": "spleeter"}), 422)
        == "model: htdemucs or bs-roformer-sw"
    )
    assert api_b.post(path, json={}).status_code == 404


def test_mcp_splits_then_mixes(mcp, tmp_path):  # noqa: F811
    tools = {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}
    assert "split_stems" in tools
    wav = tmp_path / "song.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 96000)  # 2 s
    song = structured(mcp.tool("upload", {"path": str(wav), "sound": "music"}))
    structured(
        mcp.tool("run_workflow", {"workflow_id": "echo", "inputs": QUICK})
    )  # the user's first session
    run = structured(mcp.tool("split_stems", {"take_id": song["id"]}))
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))
    assert done["run"]["status"] == "succeeded", done
    ids = [o["take_id"] for o in done["run"]["outputs"]]
    made = structured(mcp.tool("create_mix", {"name": "Tool stems", "takes": ids}))
    shown = structured(mcp.tool("show_mix", {"mix_id": made["mix_id"]}))["mix"]
    assert [t["stem"] for t in shown["doc"]["tracks"]] == PARTS
