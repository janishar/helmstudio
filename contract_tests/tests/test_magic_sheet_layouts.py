"""Saved sheet layouts (API 1.129, plan 57 follow-up; contracts/README.md "Magic: sheets", Saved layouts): through Kong
in fake mode, Save as layout keeps a spec under a name per kind (snapped, scenes dropped), a name taken in any case is
409 `Name taken`, rename and delete; another user's id is 404 and their list holds none of yours; magic kinds lists
them; Make views draws a sheet in one by name. Every JSON answer is checked against openapi.yaml with
CONTRACT_SCHEMAS=1. No GPU."""

import uuid

from helpers import STUDIO, ok
from test_magic import BOARDS

LAYOUTS = f"{STUDIO}/magic/sheet-layouts"


def box(name: str, x: float, y: float, w: float, h: float, **more) -> dict:
    return {"name": name, "tags": [], "pose": "", "x": x, "y": y, "w": w, "h": h, **more}


WINGS = {
    "layout": "wide",
    "boxes": [
        box("Wings spread", 0, 0, 1, 0.66, scene="Scene 2"),
        box("Side", 0, 0.66, 0.5, 0.34),
        box("Head", 0.5, 0.66, 0.5, 0.34),
    ],
}


def test_save_as_layout_rename_delete_and_make_views(api, api_b):
    name = f"Winged {uuid.uuid4().hex[:8]}"  # the stack keeps them: a fresh name each run
    saved = ok(api.post(LAYOUTS, json={"name": f" {name} ", "spec": WINGS}), 201)
    assert saved["name"] == name and saved["kind"] == "character"
    assert "scene" not in saved["spec"]["boxes"][0] and saved["spec"]["boxes"][0]["h"] == 2 / 3
    lid = saved["id"]
    r = api.post(LAYOUTS, json={"name": name.upper(), "spec": WINGS})
    assert r.status_code == 409 and r.json()["detail"] == "Name taken"
    r = api.post(
        LAYOUTS, json={"name": "Bad", "spec": {"layout": "tall", "boxes": [box("A", 0, 0, 0.5, 1)]}}
    )
    assert r.status_code == 422 and r.json()["detail"].startswith("spec: ")

    # the owner's only
    assert lid not in [x["id"] for x in ok(api_b.get(LAYOUTS))["layouts"]]
    assert api_b.patch(f"{LAYOUTS}/{lid}", json={"name": "Mine"}).status_code == 404
    assert api_b.delete(f"{LAYOUTS}/{lid}").status_code == 404
    assert api.delete(f"{LAYOUTS}/not-a-uuid").status_code == 404
    assert lid in [x["id"] for x in ok(api.get(LAYOUTS))["layouts"]]
    assert lid in [x["id"] for x in ok(api.get(f"{STUDIO}/magic/kinds"))["sheet_layouts"]]

    # Make views by its name, any case; spec or layout too is 422
    doc = {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [],
        "blocks": [],
        "links": [],
        "transitions": [],
        "assets": [{"id": "a1", "kind": "character", "handle": "nim", "name": "Nim", "sheet": []}],
        "notes": [],
    }
    b = ok(api.post(BOARDS, json={"name": "Layouts", "doc": doc}), 201)
    views = f"{BOARDS}/{b['id']}/assets/a1/views"
    r = api.post(views, json={"revision": 1, "saved_layout": name, "layout": "wide"})
    assert r.status_code == 422 and r.json()["detail"] == "saved_layout takes no spec or layout"
    r = api.post(views, json={"revision": 1, "saved_layout": "no such one"})
    assert (
        r.status_code == 422 and r.json()["detail"] == "no saved layout no such one for a character"
    )
    v = ok(
        api.post(
            views, json={"revision": 1, "saved_layout": name.lower(), "width": 256, "height": 256}
        ),
        202,
    )
    run = ok(api.get(f"{STUDIO}/runs/{v['started'][0]['run_id']}"))
    assert "The sheet is three panels in two rows" in run["inputs"]["prompt.text"]

    # rename, then delete
    renamed = ok(api.patch(f"{LAYOUTS}/{lid}", json={"name": f"{name} 2"}))
    assert renamed["name"] == f"{name} 2"
    assert api.delete(f"{LAYOUTS}/{lid}").status_code == 204
    assert api.patch(f"{LAYOUTS}/{lid}", json={"name": "x"}).status_code == 404
