"""The Mixer end to end through the tools alone (plan 64 phase 7, "Done means"; contracts/README.md "Mixer", "Mixer:
render", "Stems", "Mixer: buses"): helm mcp's tools/list carries every Mixer tool, then one user splits an uploaded
song into stems (the fake echo-split), makes a mix of them, sets levels, pan and every effect, adds a chorus bus and
nested groups (plan 68 "Done means": a pre send, an 8-band EQ edit, a Size lane), automates, sets the master, looks
at a time, renders the master to a file and sends the stems (one per group) to a new sequence. Fake mode, no GPU; the render and the send
are skipped when no live env runs media jobs."""

import wave

import pytest
from helpers import QUICK, wait_for
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)

TOOLS = {
    "list_mixes", "create_mix", "show_mix", "try_mix_edit", "edit_mix", "mix_revisions", "restore_mix",
    "delete_mix", "rename_mix", "mix_frame", "render_mix", "send_mix_to_timeline", "split_stems",
}  # fmt: skip
PARTS = ["vocals", "drums", "bass", "other"]


def test_a_full_mix_through_the_tools_alone(mcp, tmp_path):  # noqa: F811
    assert TOOLS <= {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}

    wav = tmp_path / "song.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 96000)  # 2 s
    song = structured(mcp.tool("upload", {"path": str(wav), "sound": "music"}))
    structured(mcp.tool("run_workflow", {"workflow_id": "echo", "inputs": QUICK}))  # a session

    # split stems (fake), then a mix of them: a track per part
    run = structured(mcp.tool("split_stems", {"take_id": song["id"]}))
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))["run"]
    assert done["status"] == "succeeded", done
    ids = [o["take_id"] for o in done["outputs"]]
    made = structured(mcp.tool("create_mix", {"name": "E2E mix", "takes": ids}))
    mid = made["mix_id"]
    shown = structured(mcp.tool("show_mix", {"mix_id": mid}))["mix"]
    tracks = shown["doc"]["tracks"]
    assert [t["stem"] for t in tracks] == PARTS
    t1, t2 = tracks[0]["id"], tracks[1]["id"]

    # levels, pan, effects, automation, the master and a section: one revision
    ops = [
        {"op": "track", "id": t1, "set": {"gain_db": -3, "pan": -20}},
        {"op": "track", "id": t2, "set": {"gain_db": -6, "solo": False}},
        {"op": "eq", "track": t1, "band": 5, "band_set": {"on": True, "hz": 350, "db": -3}},
        {"op": "compressor", "track": t1, "set": {"ratio": 4}},
        {"op": "send", "from": t1, "bus": "b1", "set": {"send_db": -12}},
        {"op": "delay", "track": t2, "set": {"note": "1/8", "ping_pong": True}},
        {"op": "limiter", "track": t2, "set": {"ceiling_db": -2}},
        {"op": "automation", "track": t1, "lane": "volume", "points": [{"t": 0, "v": -12}, {"t": 1, "v": -3}]},
        {"op": "master", "set": {"lufs": -16}},
        {"op": "bus", "id": "b1", "set": {"name": "Hall", "effect": {"room": "plate"}}},
        {"op": "mix", "set": {"bpm": 100}},
        {"op": "section_add", "section": {"name": "Intro", "at": 0}},
        # 1.158 buses: a chorus bus with a pre send, Bass and Other in Rhythm, nested in Band, a Size lane on Hall
        {"op": "bus_add", "bus": {"kind": "fx", "name": "Wide", "effect": {"type": "chorus"}}},
        {"op": "send", "from": t2, "bus": "b2", "set": {"pre": True, "send_db": -9}},
        {"op": "bus_add", "bus": {"kind": "group", "name": "Rhythm"}},
        {"op": "bus_add", "bus": {"kind": "group", "name": "Band"}},
        {"op": "route", "tracks": [tracks[2]["id"], tracks[3]["id"]], "to": "b3"},
        {"op": "route", "tracks": ["b3"], "to": "b4"},
        {"op": "send", "from": "b4", "bus": "b1", "set": {}},
        {"op": "eq", "track": "master", "band": 8, "band_set": {"on": True, "hz": 16000, "slope": 48}},
        {"op": "automation", "track": "b1", "lane": "fx:size", "points": [{"t": 0, "v": 80}, {"t": 2, "v": 150}]},
    ]  # fmt: skip
    tried = structured(mcp.tool("try_mix_edit", {"mix_id": mid, "base_revision": 1, "ops": ops}))
    assert tried["revision"] == 1
    edited = structured(mcp.tool("edit_mix", {"mix_id": mid, "base_revision": 1, "ops": ops}))
    assert edited["revision"] == 2
    doc = structured(mcp.tool("show_mix", {"mix_id": mid}))["mix"]["doc"]
    assert doc["tracks"][0]["compressor"]["ratio"] == 4 and doc["master"]["lufs"] == -16
    assert doc["master"]["eq"]["bands"][7]["slope"] == 48  # 1.166: a 48 dB/oct cut, rendered below
    assert doc["tracks"][0]["automation"]["volume"][1] == {"t": 1, "v": -3}
    assert [b["name"] for b in doc["buses"]] == ["Hall", "Wide", "Rhythm", "Band"] and doc["buses"][
        2
    ]["out"] == "b4"
    assert (
        doc["tracks"][1]["sends"]["b2"]["pre"] and doc["tracks"][0]["eq"]["bands"][4]["hz"] == 350
    )
    loop = mcp.tool(
        "try_mix_edit",
        {"mix_id": mid, "base_revision": 2, "ops": [{"op": "route", "tracks": ["b4"], "to": "b3"}]},
    )
    assert (
        loop.get("isError")
        and "That makes a loop: Rhythm feeds Band." in loop["content"][0]["text"]
    )

    frame = structured(mcp.tool("mix_frame", {"mix_id": mid, "at": 1.5}))
    assert frame["section"] == "Intro" and frame["tracks"][0]["level_db"] == -3
    assert frame["tracks"][0]["sends"] == {"b1": -12} and [b["id"] for b in frame["buses"]] == [
        "b1",
        "b2",
        "b3",
        "b4",
    ]

    # render the master to a file, then send the stems to a new sequence
    out = tmp_path / "master.wav"
    got = mcp.tool("render_mix", {"mix_id": mid, "mode": "master", "out": str(out)})
    if got.get("isError") and "no live host" in got["content"][0]["text"]:
        pytest.skip("no live env runs media jobs (ffmpeg)")
    assert structured(got)["saved"] == str(out) and out.read_bytes()[:4] == b"RIFF"
    sent = structured(mcp.tool("send_mix_to_timeline", {"mix_id": mid, "name": "E2E cut"}))
    assert sent["job"]["mode"] == "send"

    def sequence():
        tls = structured(mcp.tool("list_timelines", {}))["timelines"]
        return next((t for t in tls if t["name"] == "E2E cut"), None)

    tl = wait_for(sequence, timeout=120, interval=1, what="the sent sequence")
    view = structured(mcp.tool("show_timeline", {"timeline_id": tl["id"]}))["timeline"]
    assert len({c["track"] for c in view["clips"] if c["kind"] == "audio"}) == 3, (
        view
    )  # a track per ungrouped track and per top-level group (Vocals, Drums, Band)
