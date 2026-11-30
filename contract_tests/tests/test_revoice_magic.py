"""Revoice in Magic and the Timeline (API 1.123, contracts/README.md "Revoice: Magic and the Timeline"; plan 47
phase 2) on the fake stack: a shot run on the board, its take scanned with the board's guesses from the dialogue tied
to it, Sound › Revoice… as the shot's board run (revoice_of, its take joining the block), its refusals; the Timeline's
Use on clip: replace takes a revoice of the clip's own take."""

from helpers import STUDIO, ok, wait_for, wait_run
from test_magic import BOARDS
from test_magic_runs import shot


def board_doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [
            {"id": "shots", "name": "Shots", "role": "shots"},
            {"id": "voice", "name": "Voice", "role": "voice"},
        ],
        "blocks": [
            shot("s1", 0, "a shepherd and a lamb"),
            {
                "id": "v1",
                "lane": "voice",
                "at": 0,
                "length": 24,
                "kind": "voice",
                "name": "Morning · dialogue",
                "request": {
                    "kind": "voice",
                    "turns": [
                        {"speaker": "tom", "text": "Good morning!"},
                        {"speaker": "pip", "text": "Baa!"},
                    ],
                },
                "takes": [],
                "effects": [],
            },
        ],
        "links": [{"block": "v1", "to": ["s1"]}],
        "transitions": [],
        "assets": [
            {"id": "tom", "kind": "character", "handle": "tom", "name": "Tom", "sheet": []},
            {"id": "pip", "kind": "character", "handle": "pip", "name": "Pip", "sheet": []},
        ],
        "notes": [],
    }


def test_revoice_a_shot_on_the_board_and_use_it_on_a_clip(api, api_b):
    b = ok(api.post(BOARDS, json={"name": "Revoice", "doc": board_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    started = ok(api.post(f"{base}/run", json={"revision": 1, "blocks": ["s1"]}), 202)
    wait_run(api, started["started"][0]["run_id"])
    board = wait_for(
        lambda: (x := ok(api.get(base)))["status"]["s1"]["status"] == "done" and x, what="the shot"
    )
    take = board["doc"]["blocks"][0]["takes"][0]

    on = f"?board_id={b['id']}&block=s1"
    scan = ok(api.post(f"{STUDIO}/takes/{take}/speakers{on}", json={}), 202)
    assert wait_run(api, scan["run_id"])["status"] == "succeeded"
    scan = ok(api.get(f"{STUDIO}/takes/{take}/speakers{on}"))
    assert [(s["label"], s["guess"]) for s in scan["speakers"]] == [
        ("Tom", {"asset": "tom", "name": "Tom", "voice_id": None}),
        ("Pip", {"asset": "pip", "name": "Pip", "voice_id": None}),
    ]
    assert api_b.get(f"{STUDIO}/takes/{take}/speakers{on}").status_code == 404

    body = {"revision": ok(api.get(base))["revision"], "background_db": -3,
            "speakers": [{"id": "S1", "target": {"keep": True}}]}  # fmt: skip
    r = api.post(f"{base}/blocks/v1/revoice", json=body)
    assert r.status_code == 422 and r.json()["detail"] == "Morning is not a shot"
    assert api.post(f"{base}/blocks/zz/revoice", json=body).status_code == 404
    assert api_b.post(f"{base}/blocks/s1/revoice", json=body).status_code == 404
    started = ok(api.post(f"{base}/blocks/s1/revoice", json=body), 202)
    assert [s["block"] for s in started["started"]] == ["s1"]
    run_id = started["started"][0]["run_id"]
    done = wait_run(api, run_id)
    assert done["status"] == "succeeded" and done["workflow_id"] == "echo-revoice", done.get(
        "error"
    )
    revoiced = done["outputs"][0]["take_id"]
    board = wait_for(lambda: (x := ok(api.get(base)))["doc"]["blocks"][0]["takes"][-1] == revoiced and x,
                     what="the revoiced take on the shot")  # fmt: skip
    assert any(r["run_id"] == run_id and r.get("revoice_of") == take for r in board["runs"]), board[
        "runs"
    ]

    tl = ok(api.post(f"{STUDIO}/timelines", json={"take_ids": [take]}), 201)
    clip = tl["tracks"][0]["clips"][0]["id"]
    op = {"op": "replace", "clip": clip, "take_id": revoiced}
    edited = ok(
        api.post(f"{STUDIO}/timelines/{tl['id']}/edits", json={"base_revision": 1, "ops": [op]})
    )
    c = edited["timeline"]["tracks"][0]["clips"][0]
    assert c["take_id"] == revoiced and revoiced in c["alternatives"]
