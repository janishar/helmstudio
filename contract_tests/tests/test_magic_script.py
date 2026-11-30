"""The script (API 1.127, plan 51 phase 4; contracts/README.md "Magic: script"): through Kong in fake mode, a Script lane
goes first and holds scene blocks (heading, text, refs: the breakdown); the board rules refuse a second script lane, a
scene elsewhere, a frame on it and a scene's prompt; a breakdown edit (assets with notes, the scene's refs) and a frame
added under the scene starting with its refs; a scene never runs (named: 422 in words; Run board and the lane leave it
out) and Send leaves the Script lane out; the agent view carries the scene and its assets in use; another user's board
is 404. Every JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. No GPU."""

from helpers import ok
from test_magic import BOARDS

SCENE = {
    "kind": "scene",
    "heading": "EXT. BUS STOP – NIGHT",
    "text": "Rain. MARA checks the road.\nMARA: Not again.",
}


def doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [
            {"id": "story", "name": "Storyboard", "role": "storyboard"},
            {"id": "shots", "name": "Shots", "role": "shots"},
        ],
        "blocks": [],
        "links": [],
        "transitions": [],
        "assets": [],
        "notes": [],
    }


def add(block: dict) -> dict:
    return {"op": "add", "mode": "overwrite", "block": {"takes": [], "effects": [], **block}}


def test_script(api, api_b):
    b = ok(api.post(BOARDS, json={"name": "Script", "doc": doc()}), 201)
    base = f"{BOARDS}/{b['id']}"

    # the Script lane goes first, whatever its after; a scene on it
    ops = [
        {
            "op": "lane_add",
            "after": "shots",
            "lane": {"id": "script", "name": "Script", "role": "script"},
        },
        add(
            {
                "id": "sc1",
                "lane": "script",
                "at": 0,
                "length": 192,
                "kind": "scene",
                "name": "Scene 1",
                "request": SCENE,
            }
        ),
    ]
    e = ok(api.post(f"{base}/edits", json={"base_revision": 1, "ops": ops}))
    rev = e["revision"]
    assert [x["id"] for x in e["board"]["doc"]["lanes"]] == ["script", "story", "shots"]

    def refused(*ops: dict) -> str:
        r = api.post(f"{base}/edits", json={"base_revision": rev, "ops": list(ops)})
        assert r.status_code == 422, r.text
        return r.json()["detail"]

    assert refused({"op": "lane_add", "lane": {"name": "Script 2", "role": "script"}}) == (
        "lanes[1]: a board has one script lane, the first"
    )
    assert refused(
        add(
            {
                "lane": "story",
                "at": 0,
                "length": 24,
                "kind": "scene",
                "name": "S",
                "request": {"kind": "scene"},
            }
        )
    ) == ("blocks[1]: a scene goes on the script lane")
    assert refused(
        add(
            {
                "lane": "script",
                "at": 192,
                "length": 24,
                "kind": "frame",
                "name": "F",
                "request": {"kind": "frame"},
            }
        )
    ) == ("blocks[1]: the script lane holds scenes")
    assert refused(
        {"op": "block", "id": "sc1", "set": {"request": {"kind": "scene", "prompt": "rain"}}}
    ) == ("blocks[0]: a scene holds heading, text, refs and look_book")

    # the breakdown: assets with notes and the scene's refs; then a frame under it starts with them
    breakdown = [
        {"op": "asset_add", "asset": {"id": "mara", "kind": "character", "handle": "mara", "name": "Mara",
                                      "note": "30s, yellow raincoat"}},
        {"op": "asset_add", "asset": {"id": "stop", "kind": "place", "handle": "stop", "name": "Bus stop",
                                      "note": "rainy night, sodium light"}},
        {"op": "block", "id": "sc1", "set": {"request": SCENE | {"refs": [{"asset": "mara"}, {"asset": "stop"}]}}},
    ]  # fmt: skip
    rev = ok(api.post(f"{base}/edits", json={"base_revision": rev, "ops": breakdown}))["revision"]
    frame = add({"id": "f1", "lane": "story", "at": 48, "length": 96, "kind": "frame", "name": "Frame 1",
                 "request": {"kind": "frame", "advanced": {"echo.delay_ms": 0}}})  # fmt: skip
    e = ok(api.post(f"{base}/edits", json={"base_revision": rev, "ops": [frame]}))
    rev = e["revision"]
    f1 = next(x for x in e["board"]["doc"]["blocks"] if x["id"] == "f1")
    assert f1["request"]["refs"] == [{"asset": "mara"}, {"asset": "stop"}]

    # a scene never runs: named, the 422 in words (run and plan); the lane and stale leave it out
    for route in ("run", "plan"):
        body = {"blocks": ["sc1"]} | ({"revision": rev} if route == "run" else {})
        r = api.post(f"{base}/{route}", json=body)
        assert (
            r.status_code == 422
            and r.json()["detail"] == "A scene doesn't run: break it down into frames."
        ), r.text
    plan = ok(api.post(f"{base}/plan", json={"lane": "script"}))
    assert plan["blocks"] == []
    plan = ok(api.post(f"{base}/plan", json={"stale": True}))
    assert "sc1" not in plan["order"]

    # Send leaves the Script lane out
    # (the board has a scene and an unrun frame, no shot: a scene is never something to send)
    r = api.post(f"{base}/send", json={"revision": rev, "dry_run": True})
    assert (
        r.status_code == 422
        and r.json()["detail"] == "Nothing to send: add a shot with a take first."
    ), r.text

    # the agent view: the scene with its request; its assets in use there
    view = ok(api.get(f"{base}?view=agent"))
    scene = next(x for x in view["blocks"] if x["id"] == "sc1")
    assert scene["kind"] == "scene" and scene["request"]["heading"] == SCENE["heading"]
    assert "sc1" in next(a for a in view["assets"] if a["id"] == "mara")["used_in"]

    # another user's board is 404
    assert api_b.get(base).status_code == 404
