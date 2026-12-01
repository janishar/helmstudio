"""The Look book (API 1.127, plan 51 phase 2; contracts/README.md "Magic: sheets and the Look book"): through Kong in
fake mode, the look_book op sets the board's Look (its refusals with the op's index), the sheet takes the Look's
words, a frame's run ends with its words and colours and sends its key last with its line, the agent view carries it,
and null clears it. Every JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. No GPU."""

from helpers import STUDIO, ok, wait_for
from test_magic import BOARDS

LOOK = {"words": "35 mm film, soft grain", "palette": [{"hex": "#c8642e", "name": "rust"}]}


def board_doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "story", "name": "Storyboard", "role": "storyboard"}],
        "blocks": [
            {
                "id": "f1",
                "lane": "story",
                "at": 0,
                "length": 24,
                "kind": "frame",
                "name": "Frame 1",
                "request": {"kind": "frame", "prompt": "@mara waits", "width": 256, "height": 144},
                "takes": [],
                "effects": [],
            }
        ],
        "links": [],
        "transitions": [],
        "assets": [
            {"id": "a1", "kind": "character", "handle": "mara", "name": "Mara", "sheet": []}
        ],
        "notes": [],
    }


def test_the_look_goes_on_sheets_and_frames(api):
    b = ok(api.post(BOARDS, json={"name": "Look", "doc": board_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    edits = f"{base}/edits"
    ed = ok(
        api.post(
            edits,
            json={
                "base_revision": 1,
                "ops": [{"op": "look_book", "set": {**LOOK, "pictures": []}}],
            },
        )
    )
    assert ed["board"]["doc"]["look_book"] == {**LOOK, "pictures": []}

    # the sheet takes the Look's words (no colours on a character)
    v = ok(
        api.post(
            f"{base}/assets/a1/views",
            json={"revision": ed["revision"], "width": 256, "height": 256},
        ),
        202,
    )
    run = ok(api.get(f"{STUDIO}/runs/{v['started'][0]['run_id']}"))
    assert run["inputs"]["prompt.text"].startswith(
        "Mara. Style: 35 mm film, soft grain. A character sheet in one square image"
    )
    assert "Palette" not in run["inputs"]["prompt.text"]

    def sheeted():
        board = ok(api.get(base))
        return board if board["doc"]["assets"][0]["sheet"] else None

    board = wait_for(sheeted, what="the sheet on the asset")
    mood = board["doc"]["assets"][0]["sheet"][0]

    # refusals carry the op's index; a key from its pictures, an image take of yours
    bad = {"op": "look_book", "set": {**LOOK, "pictures": [], "key": mood}}
    r = api.post(edits, json={"base_revision": board["revision"], "ops": [bad]})
    assert r.status_code == 422 and r.json()["detail"] == "Pick the key from its pictures."
    r = api.post(
        edits,
        json={
            "base_revision": board["revision"],
            "ops": [
                {
                    "op": "look_book",
                    "set": {
                        **LOOK,
                        "pictures": [],
                        "palette": [{"hex": "#C8642E", "name": "rust"}],
                    },
                }
            ],
        },
    )
    assert r.status_code == 422 and r.json()["detail"] == "A colour is #rrggbb."
    look = {"op": "look_book", "set": {**LOOK, "pictures": [mood]}}
    board = ok(api.post(edits, json={"base_revision": board["revision"], "ops": [look]}))["board"]
    assert board["doc"]["look_book"]["pictures"] == [mood] and mood in board["takes"]
    agent = ok(api.get(base, params={"view": "agent"}))
    assert agent["look_book"]["words"] == LOOK["words"]

    # a frame's run: the Look's words and colours at the end, its key the last reference with its line
    r = ok(api.post(f"{base}/run", json={"revision": board["revision"], "blocks": ["f1"]}), 202)
    run = ok(api.get(f"{STUDIO}/runs/{r['started'][0]['run_id']}"))
    prompt = run["inputs"]["prompt.text"]
    assert "Look: 35 mm film, soft grain. Palette: rust." in prompt
    assert prompt.endswith(
        "is a look reference for colour, light and texture only, not for people or places."
    )
    assert mood in str(run["inputs"])

    # null clears it
    board = ok(api.get(base))
    board = ok(
        api.post(
            edits,
            json={"base_revision": board["revision"], "ops": [{"op": "look_book", "set": None}]},
        )
    )["board"]
    assert "look_book" not in board["doc"]


def test_an_own_look_replaces_the_boards_on_its_block(api):
    # plan 51 phase 5 (owner, 2026-12-01: "Yes, build it"): request.look_book a Look is the block's own, in place of the
    # board's on its run; its refusals as the board's, prefixed by the block
    b = ok(api.post(BOARDS, json={"name": "Own look", "doc": board_doc()}), 201)
    base, f1 = f"{BOARDS}/{b['id']}", board_doc()["blocks"][0]
    dream = {"words": "pastel haze", "palette": [], "pictures": []}
    ops = [
        {"op": "look_book", "set": {**LOOK, "pictures": []}},
        {"op": "block", "id": "f1", "set": {"request": {**f1["request"], "look_book": dream}}},
    ]
    board = ok(api.post(f"{base}/edits", json={"base_revision": 1, "ops": ops}))["board"]
    assert board["doc"]["blocks"][0]["request"]["look_book"] == dream
    r = ok(api.post(f"{base}/run", json={"revision": board["revision"], "blocks": ["f1"]}), 202)
    prompt = ok(api.get(f"{STUDIO}/runs/{r['started'][0]['run_id']}"))["inputs"]["prompt.text"]
    assert prompt.endswith("Look: pastel haze.") and "35 mm" not in prompt
    bad = {**dream, "key": "33333333-3333-4333-8333-333333333333"}
    r = api.post(
        f"{base}/edits",
        json={
            "base_revision": board["revision"],
            "ops": [
                {"op": "block", "id": "f1", "set": {"request": {**f1["request"], "look_book": bad}}}
            ],
        },
    )
    assert r.status_code == 422
    assert r.json()["detail"] == "blocks[0]: look_book: Pick the key from its pictures."
