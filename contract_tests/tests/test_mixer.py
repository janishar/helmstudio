"""The Mixer (API 1.148, alpha.13 row 7, plan 64 phases 1 and 2; contracts/README.md "Mixer"): through Kong in fake
mode, a new user makes mixes (empty, from audio takes, from a document), lists, renames and deletes them; edits by ops
(a dry run storing nothing with its summary, an apply with studio-made ids, all or nothing with the failing op's index,
a stale base revision 409, a body that does not fit), the take rules (your audio takes only, a clip within its take),
undo, redo, restore and the history, another user's mix (404 everywhere), and the 100-mix cap. Every JSON answer is
checked against openapi.yaml with CONTRACT_SCHEMAS=1. No GPU."""

import pytest
from conftest import headers, make_client
from helpers import NO_SUCH_ID, STUDIO, ok
from test_music_sound import upload_audio

MIXES = f"{STUDIO}/mixer/mixes"


def edits(revision: int, *ops: dict, dry: bool = False) -> dict:
    return {"base_revision": revision, "ops": list(ops), "dry_run": dry}


@pytest.fixture(scope="module")
def mixer(new_user):
    """A new user of their own (the 100-mix cap counts only theirs)."""
    with make_client(headers(new_user("Mixer")["access_token"])) as c:
        yield c


def test_mixes_and_edits(mixer, anon, api_b):
    song, rain = upload_audio(mixer, anon, 3.0, "music"), upload_audio(mixer, anon, 2.0, "sound")
    empty = ok(mixer.post(MIXES), 201)
    assert (empty["name"], empty["revision"], empty["doc"]["tracks"]) == ("Untitled mix", 1, [])
    master = empty["doc"]["master"]
    assert master["lufs"] == -14 and master["limiter"] == {
        "on": True,
        "ceiling_db": -1,
        "release_ms": 50,
    }

    mix = ok(
        mixer.post(MIXES, json={"name": "Hill theme mix", "takes": [song["id"], rain["id"]]}), 201
    )
    url = f"{MIXES}/{mix['id']}"
    tracks = mix["doc"]["tracks"]
    assert [t["id"] for t in tracks] == ["t1", "t2"]
    assert tracks[0]["clips"] == [{"id": "c1", "take_id": song["id"], "at": 0, "in": 0, "out": 3}]
    assert mix["duration_s"] == 3 and mix["takes"][rain["id"]]["sound"] == "sound"
    assert ok(mixer.get(MIXES, params={"q": "hill"}))["mixes"][0]["tracks"] == 2

    # a dry run stores nothing; its summary says the change
    vol = {"op": "track", "id": "t2", "set": {"gain_db": -12, "name": "Rain"}}
    dry = ok(mixer.post(f"{url}/edits", json=edits(1, vol, dry=True)))
    assert dry["dry_run"] and dry["revision"] == 1 and dry["diff"]["tracks"]["changed"] == ["t2"]
    assert dry["mix"]["doc"]["tracks"][1]["gain_db"] == -12 and ok(mixer.get(url))["revision"] == 1

    # an apply: studio makes the ids it leaves out; all or nothing
    ops = [
        vol,
        {
            "op": "automation",
            "track": "t2",
            "lane": "volume",
            "points": [{"t": 0.5, "v": -21}, {"t": 1.5, "v": -12}],
        },
        {"op": "eq", "track": "t1", "band": 3, "band_set": {"db": 4}},  # 1.156: 8 bands
        {"op": "delay", "track": "t1", "set": {"note": "1/8", "ping_pong": True}},
        {"op": "clip_split", "id": "c1", "at": 1},
        {"op": "section_add", "section": {"name": "Chorus", "at": 1}},
        {
            "op": "master",
            "set": {"lufs": -16, "reference": {"take_id": song["id"], "strength": 50}},
        },
        {"op": "mix", "set": {"bpm": 96}},
    ]
    done = ok(mixer.post(f"{url}/edits", json=edits(1, *ops), headers={"X-Helm-Client": "web"}))
    d = done["mix"]["doc"]
    assert (
        done["revision"] == 2
        and done["diff"]["clips"]["added"] == ["c3"]
        and done["diff"]["sections"]["added"] == ["s1"]
    )
    bands = d["tracks"][0]["eq"]["bands"]
    assert [c["id"] for c in d["tracks"][0]["clips"]] == ["c1", "c3"]
    assert len(bands) == 8 and bands[1]["hz"] == 1200 and bands[2]["db"] == 4
    assert (
        d["master"]["reference"] == {"take_id": song["id"], "strength": 50, "match": True}
        and d["bpm"] == 96
    )
    assert "Rain volume 0.0 → −12.0 dB" in done["summary"]

    bad = mixer.post(f"{url}/edits", json=edits(2, {"op": "track", "id": "t1", "set": {"pan": 10}},
                                                 {"op": "track_delete", "id": "nope"}))  # fmt: skip
    assert bad.status_code == 422 and bad.json() == {"detail": "That track is gone.", "op_index": 1}
    taken = mixer.post(f"{url}/edits", json=edits(2, {"op": "clip_add", "track": "t1", "clip": {
        "take_id": rain["id"], "at": 0.5, "out": 1}}))  # fmt: skip
    assert taken.status_code == 422 and taken.json()["detail"].endswith(" is taken there.")
    past = mixer.post(f"{url}/edits", json=edits(2, {"op": "clip_trim", "id": "c2", "out": 5}))
    assert past.status_code == 422 and past.json()["detail"] == "c2 runs past its take's end."
    alien = mixer.post(f"{url}/edits", json=edits(2, {"op": "clip_add", "track": "t1", "clip": {
        "take_id": NO_SUCH_ID, "at": 10, "out": 1}}))  # fmt: skip
    assert alien.status_code == 422 and alien.json()["detail"] == f"take {NO_SUCH_ID} not found"
    shape = mixer.post(f"{url}/edits", json=edits(2, {"op": "track", "id": "t1", "x": 1}))
    assert shape.status_code == 422 and shape.json() == {"detail": "ops[0]: unknown field x"}
    assert mixer.post(f"{url}/edits", json=edits(1, vol)).status_code == 409
    assert ok(mixer.get(url))["revision"] == 2  # nothing stored on any error

    # history: undo, redo, restore
    revs = ok(mixer.get(f"{url}/revisions"))["revisions"]
    assert [(r["revision"], r["tracks"]) for r in revs] == [(2, 2), (1, 2)] and revs[0][
        "via"
    ] == "web"
    assert (
        revs[0]["ops_summary"].startswith("track, automation")
        and revs[1]["ops_summary"] == "create"
    )
    undone = ok(mixer.post(f"{url}/undo", json={"revision": 2}))
    assert undone["revision"] == 3 and undone["can_redo"] and undone["doc"]["sections"] == []
    redone = ok(mixer.post(f"{url}/redo", json={"revision": 3}))
    assert redone["doc"]["sections"][0]["name"] == "Chorus" and not redone["can_redo"]
    assert mixer.post(f"{url}/redo", json={"revision": 4}).status_code == 409
    back = ok(mixer.post(f"{url}/restore", json={"revision": 4, "to": 1}))
    assert back["revision"] == 5 and back["doc"]["sections"] == []
    assert mixer.post(f"{url}/restore", json={"revision": 5, "to": 99}).status_code == 422

    # rename; another user's mix is 404 everywhere; delete
    assert ok(mixer.patch(url, json={"name": " Hills "}))["name"] == "Hills"
    for r in (api_b.get(url), api_b.patch(url, json={"name": "x"}), api_b.delete(url),
              api_b.post(f"{url}/edits", json=edits(5, vol)), api_b.get(f"{url}/revisions")):  # fmt: skip
        assert r.status_code == 404
    assert api_b.post(MIXES, json={"takes": [song["id"]]}).status_code == 422  # A's take
    assert mixer.get(f"{MIXES}/not-a-uuid").status_code == 404
    assert mixer.delete(url).status_code == 204 and mixer.get(url).status_code == 404


def test_the_take_rules_on_create(mixer, anon):
    for body, why in (
        ({"takes": [NO_SUCH_ID]}, f"take {NO_SUCH_ID} not found"),
        ({"takes": [NO_SUCH_ID], "doc": {}}, "doc and takes are not allowed together"),
        ({"name": ""}, "name must be 1-80 characters"),
    ):
        r = mixer.post(MIXES, json=body)
        assert r.status_code == 422 and r.json()["detail"] == why, r.text
    rain = upload_audio(mixer, anon, 2.0, "sound")
    doc = {"reverb_kind": "hall", "sections": [], "master": {"gain_db": 0, "lufs": None},
           "tracks": [{"id": "t1", "name": "A", "gain_db": 0, "pan": 0, "mute": False, "solo": False,
                       "clips": [{"id": "c1", "take_id": rain["id"], "at": 0, "in": 0, "out": 9}]}]}  # fmt: skip
    r = mixer.post(MIXES, json={"doc": doc})
    assert r.status_code == 422 and r.json()["detail"] == "c1 runs past its take's end."
    doc["tracks"][0]["clips"][0]["out"] = 2
    made = ok(mixer.post(MIXES, json={"doc": doc}), 201)
    assert made["doc"]["master"]["lufs"] is None and made["duration_s"] == 2
    # 1.156: a document of the old shape is upgraded: FX 1 Reverb with its room
    fx = made["doc"]["buses"][0]
    assert (fx["kind"], fx["name"], fx["effect"]["room"]) == ("fx", "Reverb", "hall")
    mixer.delete(f"{MIXES}/{made['id']}")


def test_a_hundred_mixes(new_user):
    with make_client(headers(new_user("mixer-cap")["access_token"])) as c:
        for _ in range(100):
            ok(c.post(MIXES), 201)
        r = c.post(MIXES)
        assert r.status_code == 409 and r.json() == {
            "detail": "You have 100 mixes; delete some first."
        }
        assert len(ok(c.get(MIXES))["mixes"]) == 100
