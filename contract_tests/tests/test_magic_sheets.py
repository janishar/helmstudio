"""Magic sheets (API 1.127, plan 51 phase 1; contracts/README.md "Magic: sheets and the Look book"): through Kong in
fake mode, Make views with no views makes the asset's kind's sheet (one run, its own prompt with the detail), whose
take goes first on the asset's sheet named `Prop sheet`; a sheet is never a first frame (422 with only a sheet, the
first named view otherwise). Every JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. No GPU."""

from helpers import STUDIO, ok, wait_for
from test_magic import BOARDS


def lamp_doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [
            {
                "id": "s1",
                "lane": "shots",
                "at": 0,
                "length": 24,
                "kind": "video",
                "name": "Shot 1",
                "request": {
                    "kind": "video",
                    "model": "echo-image-to-video",
                    "prompt": "The lamp flickers",
                    "first": {"asset": "a1"},
                },
                "takes": [],
                "effects": [],
            }
        ],
        "links": [],
        "transitions": [],
        "assets": [
            {
                "id": "a1",
                "kind": "prop",
                "handle": "lamp",
                "name": "Lamp",
                "note": "a brass lantern",
                "sheet": [],
            }
        ],
        "notes": [],
    }


def test_a_sheet_goes_first_and_is_never_a_frame(api):
    b = ok(api.post(BOARDS, json={"name": "Lamp", "doc": lamp_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    views = f"{base}/assets/a1/views"
    # no views: the prop's sheet, one run, its words with the detail (a small size keeps the fake run quick)
    body = {"revision": 1, "detail": "the brass clasp", "width": 256, "height": 256}
    v = ok(api.post(views, json=body), 202)
    assert [s["view"] for s in v["started"]] == ["Prop sheet"]
    run = ok(api.get(f"{STUDIO}/runs/{v['started'][0]['run_id']}"))
    prompt = run["inputs"]["prompt.text"]
    assert prompt.startswith("Lamp (a brass lantern). A prop design sheet in one square image")
    assert "a large close-up of its key detail (the brass clasp)" in prompt
    r = api.post(views, json={**body, "detail": "x" * 121})
    assert r.status_code == 422

    def sheeted():
        board = ok(api.get(base))
        return board if board["doc"]["assets"][0]["sheet"] else None

    board = wait_for(sheeted, what="the sheet on the asset")
    asset = board["doc"]["assets"][0]
    sheet = asset["sheet"][0]
    assert asset["views"] == {sheet: "Prop sheet"}

    # a sheet is never a first frame: only a sheet is refused
    r = api.post(f"{base}/run", json={"revision": board["revision"], "blocks": ["s1"]})
    assert r.status_code == 422
    assert r.json()["detail"] == "Shot 1: Lamp has only a sheet: add a Front view for a first frame"

    # a named view goes after the sheet, and is the first frame
    v = ok(api.post(views, json={"revision": board["revision"], "views": ["Front"]}), 202)

    def viewed():
        board = ok(api.get(base))
        return board if len(board["doc"]["assets"][0]["sheet"]) == 2 else None

    board = wait_for(viewed, what="the Front view on the sheet")
    front = board["doc"]["assets"][0]["sheet"][1]
    assert board["doc"]["assets"][0]["views"][front] == "Front"
    r = ok(api.post(f"{base}/run", json={"revision": board["revision"], "blocks": ["s1"]}), 202)
    shot = ok(api.get(f"{STUDIO}/runs/{r['started'][0]['run_id']}"))
    assert front in str(shot["inputs"]) and sheet not in str(shot["inputs"])
