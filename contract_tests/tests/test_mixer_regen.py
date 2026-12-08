"""Regenerate part (API 1.153, plan 66 phases 2-4; contracts/README.md "Mixer: regenerate"): a drum stem's range
made again Via song by the fakes (echo-repaint of its song, echo-split again), placed as its own clip with 30 ms
crossfades in one studio revision, the new drums a version of the clip's take (Versions, the clip op's take_id,
undo); the refusals; helm mcp's regenerate_part with wait. Fake mode, no GPU."""

import wave

from helpers import QUICK, STUDIO, detail, new_session, ok, wait_for, wait_run
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)
from test_music_sound import upload_audio


def stem_mix(api, anon) -> tuple[dict, str, list[str]]:
    """An 8 s song split by echo-split and a mix of its four stems: (the mix, the song, the stems)."""
    new_session(api)
    song = upload_audio(api, anon, 8.0, "music")
    ok(api.patch(f"{STUDIO}/takes/{song['id']}", json={"title": "Hill theme"}))
    done = wait_run(api, ok(api.post(f"{STUDIO}/takes/{song['id']}/stems", json={}), 202)["id"])
    assert done["status"] == "succeeded", done.get("error")
    stems = [o["take_id"] for o in done["outputs"]]
    return ok(api.post(f"{STUDIO}/mixer/mixes", json={"takes": stems}), 201), song["id"], stems


def placed(api, mix_id: str) -> dict:
    """The mix once its regenerates are gone (placed), failing on a failed one."""

    def check():
        m = ok(api.get(f"{STUDIO}/mixer/mixes/{mix_id}"))
        assert not [g for g in m["regens"] if g["state"] == "failed"], m["regens"]
        return not m["regens"] and m

    return wait_for(check, what="the regenerate placed")


def test_regenerate_a_stem_range_via_song(api, anon):
    mix, song, stems = stem_mix(api, anon)
    path = f"{STUDIO}/mixer/mixes/{mix['id']}/regenerate"
    body = {"base_revision": 1, "clips": ["c2"], "mode": "repaint", "from": 2, "to": 6}
    g = ok(api.post(path, json=body), 202)
    assert (g["state"], g["via"], g["step"], g["clips"]) == ("running", "song", "repaint", ["c2"])
    run = ok(api.get(f"{STUDIO}/runs/{g['run_ids'][0]}"))
    assert run["workflow_id"] == "echo-repaint"
    assert run["inputs"]["repaint.source"] == {"take_id": song}
    m = placed(api, mix["id"])
    assert m["revision"] == 2
    clips = m["doc"]["tracks"][1]["clips"]
    assert [(c["at"], c["in"], c.get("crossfade")) for c in clips] == [(0, 0, 0.03), (2, 2, 0.03), (6, 6, None)]
    new = clips[1]["take_id"]
    assert new != stems[1] and m["versions"][stems[1]] == [stems[1], new]
    t = ok(api.get(f"{STUDIO}/takes/{new}"))
    assert t["audio"]["stem"] == "drums" and t["audio"]["stem_of"] == song and t["title"] == "Hill theme · Drums"
    rev = ok(api.get(f"{STUDIO}/mixer/mixes/{mix['id']}/revisions"))["revisions"][0]
    assert (rev["by"], rev["ops_summary"]) == ("studio", "regenerate")

    # Versions: the original back on the range clip, another take refused; undo takes the place back
    edit = f"{STUDIO}/mixer/mixes/{mix['id']}/edits"
    op = {"op": "clip", "id": clips[1]["id"], "set": {"take_id": stems[0]}}
    assert detail(api.post(edit, json={"base_revision": 2, "ops": [op]}), 422) == "Not a version of this clip"
    op["set"]["take_id"] = stems[1]
    ok(api.post(edit, json={"base_revision": 2, "ops": [op]}))
    ok(api.post(f"{STUDIO}/mixer/mixes/{mix['id']}/undo", json={"revision": 3}))
    back = ok(api.post(f"{STUDIO}/mixer/mixes/{mix['id']}/undo", json={"revision": 4}))
    assert len(back["doc"]["tracks"][1]["clips"]) == 1


def test_regenerate_refusals_and_stop(api, api_b, anon):
    mix, _, _ = stem_mix(api, anon)
    path = f"{STUDIO}/mixer/mixes/{mix['id']}/regenerate"
    body = {"base_revision": 1, "clips": ["c2"], "mode": "repaint", "from": 2, "to": 6}
    assert detail(api.post(path, json=body | {"to": 4}), 422) == "Range 3-90 s"
    assert detail(api.post(path, json=body | {"from": 6, "to": 10}), 422) == "Outside the clip"
    assert detail(api.post(path, json=body | {"base_revision": 9}), 409).startswith("mix changed")
    assert api_b.post(path, json=body).status_code == 404
    g = ok(api.post(path, json=body | {"mode": "cover", "keep": 0.8, "from": None, "to": None}), 202)
    ok(api.delete(f"{path}/{g['id']}"), 204)
    assert ok(api.get(f"{STUDIO}/mixer/mixes/{mix['id']}"))["regens"] == []
    assert api.delete(f"{path}/{g['id']}").status_code == 404


def test_new_part_by_lego_lands_on_a_new_track(api, anon):
    """API 1.154 (plan 66 phase 7): a new part made by Lego (the fake: echo-repaint of the first context take) on a new
    track after the clip's, named by the part, one clip on the range; via lego refused on a cover."""
    mix, _, stems = stem_mix(api, anon)
    path = f"{STUDIO}/mixer/mixes/{mix['id']}/regenerate"
    body = {"base_revision": 1, "clips": ["c2"], "mode": "new_part", "track": "strings", "from": 2, "to": 6}
    assert detail(api.post(path, json=body | {"track": None}), 422) == "Name the part"
    cover = {"base_revision": 1, "clips": ["c2"], "mode": "cover", "via": "lego"}
    assert detail(api.post(path, json=cover), 422) == "Lego can't cover"
    g = ok(api.post(path, json=body), 202)
    assert (g["via"], g["track"], g["mode"]) == ("lego", "strings", "new_part")
    run = ok(api.get(f"{STUDIO}/runs/{g['run_ids'][0]}"))
    assert run["inputs"]["repaint.source"] == {"take_id": stems[0]} and run["inputs"]["prompt.text"] == "strings"
    m = placed(api, mix["id"])
    track = m["doc"]["tracks"][2]
    assert m["revision"] == 2 and track["name"] == "Strings" and len(m["doc"]["tracks"]) == 5
    (clip,) = track["clips"]
    assert (clip["at"], clip["in"], clip["out"]) == (2, 2, 6)
    assert ok(api.get(f"{STUDIO}/takes/{clip['take_id']}"))["title"] == "Hill theme · Strings"


def test_mcp_regenerate_part_waits(mcp, tmp_path):  # noqa: F811
    assert "regenerate_part" in {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}
    wav = tmp_path / "song.wav"
    with wave.open(str(wav), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 48000 * 8)  # 8 s
    song = structured(mcp.tool("upload", {"path": str(wav), "sound": "music"}))
    structured(mcp.tool("run_workflow", {"workflow_id": "echo", "inputs": QUICK}))  # the user's first session
    run = structured(mcp.tool("split_stems", {"take_id": song["id"]}))
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))
    assert done["run"]["status"] == "succeeded", done
    made = structured(mcp.tool("create_mix", {"takes": [o["take_id"] for o in done["run"]["outputs"]]}))
    out = structured(mcp.tool("regenerate_part", {"mix_id": made["mix_id"], "clips": ["c3"], "mode": "new_take",
                                                  "wait": True}))  # fmt: skip
    assert out["revision"] == 2, out
    shown = structured(mcp.tool("show_mix", {"mix_id": made["mix_id"]}))["mix"]
    assert len(shown["doc"]["tracks"][2]["clips"]) == 1 and shown["versions"] and shown["regens"] == []
