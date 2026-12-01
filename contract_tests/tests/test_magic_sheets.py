"""Magic sheets (API 1.127, plan 51 phase 1; contracts/README.md "Magic: sheets and the Look book"): through Kong in
fake mode, Make views with no views makes the asset's kind's sheet (one run, its own prompt with the detail), whose
take goes first on the asset's sheet named `Prop sheet`; a sheet is never a first frame (422 with only a sheet, the
first named view otherwise). Every JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. No GPU."""

from helpers import STUDIO, ok, png_bytes, upload, wait_for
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


def test_a_freeform_asset_draws_its_own_pictures(api):
    """API 1.127, plan 52 (contracts/README.md "Magic: freeform assets"): each picture from its own prompt, no sheet,
    no voice; a shot's first frame is the picture its words pick ("walks away": Back), else the first."""
    doc = lamp_doc()
    doc["assets"] = [
        {"id": "a1", "kind": "freeform", "handle": "dragon", "name": "Dragon", "sheet": []}
    ]
    doc["blocks"][0]["request"]["prompt"] = "Dragon walks away"
    b = ok(api.post(BOARDS, json={"name": "Dragon", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    views = f"{base}/assets/a1/views"
    for body, why in (
        ({"revision": 1}, "Main needs a prompt"),
        ({"revision": 1, "views": ["Sheet"], "prompts": ["x"]}, "A freeform asset has no sheet."),
        ({"revision": 1, "prompts": ["x", "y"]}, "prompts are at most one per view"),
    ):
        r = api.post(views, json=body)
        assert r.status_code == 422 and r.json()["detail"] == why
    r = api.post(
        f"{base}/edits",
        json={"base_revision": 1, "ops": [{"op": "asset", "id": "a1", "set": {"voice_id": "v1"}}]},
    )
    assert r.status_code == 422 and r.json()["detail"] == "A freeform asset has no voice."

    prompts = ["A small green dragon, copper wings, sitting", "The same dragon from behind"]
    body = {
        "revision": 1,
        "views": ["Main", "Back"],
        "prompts": prompts,
        "width": 256,
        "height": 256,
    }
    v = ok(api.post(views, json=body), 202)
    assert [s["view"] for s in v["started"]] == ["Main", "Back"]
    run = ok(api.get(f"{STUDIO}/runs/{v['started'][0]['run_id']}"))
    assert run["inputs"]["prompt.text"] == prompts[0]

    def drawn():
        board = ok(api.get(base))
        return board if len(board["doc"]["assets"][0]["sheet"]) == 2 else None

    board = wait_for(drawn, what="both pictures on the asset")
    asset = board["doc"]["assets"][0]
    back = next(t for t, name in asset["views"].items() if name == "Back")
    main = next(t for t, name in asset["views"].items() if name == "Main")
    r = ok(api.post(f"{base}/run", json={"revision": board["revision"], "blocks": ["s1"]}), 202)
    shot = ok(api.get(f"{STUDIO}/runs/{r['started'][0]['run_id']}"))
    assert back in str(shot["inputs"]) and main not in str(shot["inputs"])


def test_what_went_in_names_the_cells(api, anon):
    """Plan 54 (contracts/README.md "Made with: what went in"): a panel run keeps the sheet cells it sends, so its
    take's made_with.sent names each cut ("Mara · Back" for "walks away", after the front;
    from 1.128 the box's name); a picture with no take
    yet reads what it would send (the whole sheet, named by its asset). The sheet is an uploaded picture named
    Turnaround (a sheet with no spec, as made before 1.128: the default boxes, never checked); the fake runner's own
    sheet is a gradient, Layout off, sent whole (test_a_sheet_drawn_in_a_spec)."""
    doc = {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [
            {"id": "story", "name": "Storyboard", "role": "storyboard"},
            {"id": "shots", "name": "Shots", "role": "shots"},
        ],
        "blocks": [],
        "links": [],
        "transitions": [],
        "assets": [
            {"id": "a1", "kind": "character", "handle": "mara", "name": "Mara", "sheet": []}
        ],
        "notes": [],
    }
    b = ok(api.post(BOARDS, json={"name": "Cells", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    sheet = upload(api, anon, png_bytes(256, 256), "mara.png")["id"]
    board = ok(
        api.post(
            f"{base}/edits",
            json={
                "base_revision": b["revision"],
                "ops": [
                    {
                        "op": "asset",
                        "id": "a1",
                        "set": {"sheet": [sheet], "views": {sheet: "Turnaround"}},
                    }
                ],
            },
        )
    )["board"]

    def block(id: str, lane: str, kind: str, request: dict) -> dict:
        return {
            "op": "add",
            "mode": "overwrite",
            "block": {
                "id": id,
                "lane": lane,
                "at": 0,
                "length": 24,
                "kind": kind,
                "name": id,
                "request": {"kind": kind, "advanced": {"echo.delay_ms": 0}, **request},
                "takes": [],
                "effects": [],
            },
        }

    ops = [
        block(
            "f1",
            "story",
            "frame",
            {
                "refs": [{"asset": "a1"}],
                "panels": [{"id": "p1", "length": 24, "action": "@mara walks away"}],
            },
        ),
        block("i1", "shots", "image", {"prompt": "Mara at the stop", "refs": [{"asset": "a1"}]}),
    ]
    e = ok(api.post(f"{base}/edits", json={"base_revision": board["revision"], "ops": ops}))

    # a picture with no take: Model reads names the sheet it sends
    agent = ok(api.get(f"{base}?view=agent"))
    reads = {x["id"]: x for x in agent["blocks"]}["i1"]["reads"]
    assert [(x["take_id"], x["what"]) for x in reads["refs"]] == [(sheet, "Mara")]
    assert "Mara at the stop" in reads["prompt"]

    # a panel's take names the cells it was sent
    ok(api.post(f"{base}/run", json={"revision": e["revision"], "panels": [{"block": "f1"}]}), 202)

    def drawn():
        board = ok(api.get(base))
        return board if board["status"]["f1"]["status"] == "done" else None

    board = wait_for(drawn, what="the panel drawn")
    f1 = next(x for x in board["doc"]["blocks"] if x["id"] == "f1")
    take = f1["request"]["panels"][0]["takes"]["film"]
    sent = ok(api.get(f"{STUDIO}/takes/{take}"))["made_with"]["sent"]
    assert [(x["take_id"], x.get("cell")) for x in sent] == [
        (sheet, "Mara · Front"),
        (sheet, "Mara · Back"),
    ]
    assert sent[1]["crop"] == {"x": 0.75, "y": 0, "w": 0.25, "h": 0.5}


def test_a_sheet_drawn_in_a_spec(api):
    """API 1.128, plan 57 (contracts/README.md "Magic: sheets"): the asset op keeps the next sheet's spec (snapped, in
    reading order); Make views draws the sheet in it (the grid in words, each box's pose by its place) and keeps it with
    the sheet's take, with the boxes found on the picture or layout_off; a spec or layout that breaks the rules is 422;
    the draft from the note and the scenes stores nothing."""
    doc = lamp_doc()
    doc["assets"] = [
        {
            "id": "a1",
            "kind": "character",
            "handle": "bramble",
            "name": "Bramble",
            "note": "a grey horse",
            "sheet": [],
        }
    ]
    doc["blocks"] = []
    b = ok(api.post(BOARDS, json={"name": "Bramble", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    views = f"{base}/assets/a1/views"

    draft = ok(api.get(f"{base}/assets/a1/sheet-draft"))
    assert draft["layout"] == "wide" and [x["name"] for x in draft["boxes"]] == [
        "Front",
        "Side",
        "Back",
        "Head",
    ]
    assert api.get(f"{base}/assets/a9/sheet-draft").status_code == 404

    third = 1 / 3
    spec = {
        "layout": "wide",
        "boxes": [
            {
                "name": "Side",
                "tags": ["side", "main"],
                "pose": "full body, in profile",
                "x": 0,
                "y": 0,
                "w": 0.66,
                "h": 0.5,
            },
            {
                "name": "Head",
                "tags": ["close-up", "face"],
                "pose": "head close-up",
                "x": 0.66,
                "y": 0,
                "w": 0.34,
                "h": 0.5,
            },
            {
                "name": "Galloping",
                "tags": ["galloping"],
                "pose": "galloping, side on",
                "scene": "Scene 2",
                "x": 0,
                "y": 0.5,
                "w": 1,
                "h": 0.5,
            },
        ],
    }
    e = ok(
        api.post(
            f"{base}/edits",
            json={"base_revision": 1, "ops": [{"op": "asset", "id": "a1", "set": {"spec": spec}}]},
        )
    )
    kept = e["board"]["doc"]["assets"][0]["spec"]
    assert [(x["name"], x["x"], x["w"]) for x in kept["boxes"]] == [
        ("Side", 0, 2 * third),
        ("Head", 2 * third, third),
        ("Galloping", 0, 1),
    ]
    bad = {**spec, "boxes": spec["boxes"][:2] + [{**spec["boxes"][2], "w": 0.5}]}
    r = api.post(
        f"{base}/edits",
        json={
            "base_revision": e["revision"],
            "ops": [{"op": "asset", "id": "a1", "set": {"spec": bad}}],
        },
    )
    assert r.status_code == 422 and r.json()["detail"].endswith("row 2: its boxes fill the width")
    for body, why in (
        (
            {"layout": "prop"},
            "layout must be one of tall, wide, flying, serpent, tiny for a character",
        ),
        ({"layout": "wide", "spec": spec}, "spec or layout, not both"),
        ({"views": ["Front"], "layout": "wide"}, "spec and layout are for a sheet"),
    ):
        r = api.post(views, json={"revision": e["revision"], **body})
        assert r.status_code == 422 and r.json()["detail"] == why

    # no spec in the call: the asset's own
    v = ok(api.post(views, json={"revision": e["revision"], "width": 256, "height": 256}), 202)
    prompt = ok(api.get(f"{STUDIO}/runs/{v['started'][0]['run_id']}"))["inputs"]["prompt.text"]
    assert "The sheet is three panels in two rows, split by thin white lines." in prompt
    assert (
        "a wide panel on the left taking two thirds of the width and a narrow panel on the right taking one third"
        in prompt
    )
    assert "Exactly three panels, no more. No borders, no labels or letters." in prompt
    assert "Bottom row, the full-width panel: galloping, side on." in prompt

    def sheeted():
        board = ok(api.get(base))
        return board if board["doc"]["assets"][0]["sheet"] else None

    asset = wait_for(sheeted, what="the sheet on the asset")["doc"]["assets"][0]
    drawn = asset["specs"][asset["sheet"][0]]
    assert [x["name"] for x in drawn["boxes"]] == ["Side", "Head", "Galloping"]
    # the fake runner draws a gradient: no gutter and no even line anywhere, so the layout is off
    assert drawn.get("layout_off") is True and "found" not in drawn
