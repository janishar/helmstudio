"""The Mixer's tools (API 1.148, plan 64 phases 1 and 2; contracts/README.md "Mixer"): helm mcp's tools/list carries
them (edit_mix, restore_mix and delete_mix destructive) and a mix is made from an uploaded song, read, tried, edited,
rolled back and deleted through the tools alone; the in-app Assistant proposes a change (a mix_edit card carrying the
ops, nothing written before the Yes), the user's Yes writes it as one revision via assistant with its summary, and
delete_mix waits for the delete card. Fake mode, no GPU."""

import wave

from helpers import STUDIO, ok, wait_for
from test_assistant import TAB, assistant, screen  # noqa: F401  (assistant is a fixture)
from test_director import fake, fake_ctl  # noqa: F401  (fake_ctl is a fixture)
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)
from test_music_sound import upload_audio

MIXES = f"{STUDIO}/mixer/mixes"
THREADS = f"{STUDIO}/assistant/threads"
TOOLS = {
    "list_mixes",
    "create_mix",
    "show_mix",
    "try_mix_edit",
    "edit_mix",
    "mix_revisions",
    "restore_mix",
    "delete_mix",
    "rename_mix",
}


def test_mcp_mixes_a_song_through_the_tools_alone(mcp, tmp_path):  # noqa: F811
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    assert TOOLS <= set(tools)
    for name in ("edit_mix", "restore_mix", "delete_mix"):
        assert tools[name]["annotations"]["destructiveHint"] is True
    assert "$ref" not in str(tools["edit_mix"]["inputSchema"])  # the ops inlined

    song = tmp_path / "song.wav"
    with wave.open(str(song), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 96000)  # 2 s
    take = structured(mcp.tool("upload", {"path": str(song), "sound": "music"}))
    made = structured(mcp.tool("create_mix", {"name": "Tool mix", "takes": [take["id"]]}))
    assert made["revision"] == 1 and made["name"] == "Tool mix"
    mid = made["mix_id"]
    assert [m["id"] for m in structured(mcp.tool("list_mixes", {"q": "tool"}))["mixes"]] == [mid]
    shown = structured(mcp.tool("show_mix", {"mix_id": mid}))["mix"]
    assert shown["doc"]["tracks"][0]["clips"][0]["take_id"] == take["id"]

    ops = [
        {"op": "track", "id": "t1", "set": {"gain_db": -3, "pan": -12}},
        {"op": "compressor", "track": "t1", "set": {"ratio": 4}},
        {"op": "send", "from": "t1", "bus": "b1", "set": {"send_db": -18}},
        {
            "op": "automation",
            "track": "t1",
            "lane": "send:b1",
            "points": [{"t": 0, "v": -30}, {"t": 1, "v": -12}],
        },
        {"op": "master", "set": {"lufs": -9}},
    ]
    tried = structured(mcp.tool("try_mix_edit", {"mix_id": mid, "base_revision": 1, "ops": ops}))
    assert tried["revision"] == 1 and "pan C → L12" in tried["summary"]
    done = structured(mcp.tool("edit_mix", {"mix_id": mid, "base_revision": 1, "ops": ops}))
    assert done["revision"] == 2 and done["diff"]["tracks"]["changed"] == ["t1"]
    stale = mcp.tool("edit_mix", {"mix_id": mid, "base_revision": 1, "ops": ops})
    assert stale.get("isError") and "409" in stale["content"][0]["text"]
    revs = structured(mcp.tool("mix_revisions", {"mix_id": mid}))["revisions"]
    assert [(r["revision"], r["via"]) for r in revs][:1] == [(2, "mcp")]
    back = structured(mcp.tool("restore_mix", {"mix_id": mid, "revision": 2, "to": 1}))
    assert back == {"revision": 3}
    assert structured(mcp.tool("show_mix", {"mix_id": mid}))["mix"]["doc"]["master"]["lufs"] == -14
    # alpha.13 row 7: rename_mix, as the page's Rename
    assert structured(mcp.tool("rename_mix", {"mix_id": mid, "name": "Tool mix 2"})) == {
        "mix_id": mid,
        "name": "Tool mix 2",
    }
    assert structured(mcp.tool("delete_mix", {"mix_id": mid})) == {"deleted": mid}
    gone = mcp.tool("show_mix", {"mix_id": mid})
    assert gone.get("isError") and "404" in gone["content"][0]["text"]


def test_the_assistant_proposes_a_mix_change_and_writes_it_after_the_yes(api_b, anon, assistant):  # noqa: F811
    user = api_b
    song = upload_audio(user, anon, 2.0, "music")
    mid = ok(user.post(MIXES, json={"name": "Assistant mix", "takes": [song["id"]]}), 201)["id"]
    url = f"{MIXES}/{mid}"
    turl = f"{THREADS}/{ok(user.post(THREADS, json={'client_id': TAB}), 201)['id']}"

    def say(text: str) -> None:
        ok(user.post(f"{turl}/messages", json={"kind": "message", "client_id": TAB, "text": text,
                                               "screen": screen("/mixer")}), 202)  # fmt: skip

    def answer(card: dict, yes: str) -> None:
        ok(user.post(f"{turl}/messages", json={"kind": "answer", "client_id": TAB, "card_id": card["id"],
                                               "answer": yes}), 202)  # fmt: skip

    def waiting():
        got = ok(user.get(turl))
        cards = [
            e["card"]
            for e in got["entries"]
            if e["kind"] == "card" and e["card"]["state"] == "waiting"
        ]
        return cards[0] if cards else None

    def idle():
        got = ok(user.get(turl))
        return got if got["state"] == "idle" else None

    try:
        lower = [{"op": "track", "id": "t1", "set": {"gain_db": -4.5}}]
        fake("POST", "/__script", {assistant: [
            {"content": "Reading.", "tool_calls": [{"tool": "show_mix", "args": {"mix_id": mid}}]},
            {"content": "Lowering.", "tool_calls": [{"tool": "edit_mix",
                                                     "args": {"mix_id": mid, "base_revision": 1, "ops": lower}}]},
            {"content": "Lowered it 4.5 dB."},
        ]})  # fmt: skip
        say("lower the song 4.5 dB")
        card = wait_for(waiting, timeout=60, what="the mix_edit card")
        assert card["kind"] == "mix_edit" and card["tags"] == ["changes the mix"]
        assert card["mix"] == {"mix_id": mid, "base_revision": 1, "ops": lower}
        assert card["rows"][0]["label"] == "Change" and card["rows"][0]["value"].endswith(
            "volume 0.0 → −4.5 dB"
        )
        assert ok(user.get(url))["revision"] == 1  # nothing written before the Yes
        answer(card, "yes")
        got = wait_for(idle, timeout=60, what="the assistant's answer")
        texts = [e["line"]["text"] for e in got["entries"] if e["kind"] == "line"]
        assert any(t.startswith("Changed the mix · ") for t in texts), texts
        top = ok(user.get(f"{url}/revisions"))["revisions"][0]
        assert (
            top["revision"] == 2
            and top["via"] == "assistant"
            and top["ops_summary"].endswith("volume 0.0 → −4.5 dB")
        )

        # delete_mix waits for the delete card; Not now deletes nothing
        fake("POST", "/__script", {assistant: [
            {"content": "Deleting.", "tool_calls": [{"tool": "delete_mix", "args": {"mix_id": mid}}]},
            {"content": "Kept it."},
        ]})  # fmt: skip
        say("delete this mix")
        card = wait_for(waiting, timeout=60, what="the delete card")
        assert card["kind"] == "delete" and card["title"] == "Delete this mix?"
        assert {"label": "Mix", "value": "Assistant mix"} in card["rows"]
        answer(card, "not_now")
        wait_for(idle, timeout=60, what="the answer after Not now")
        assert ok(user.get(url))["revision"] == 2
    finally:
        user.delete(turl)
        user.delete(url)
