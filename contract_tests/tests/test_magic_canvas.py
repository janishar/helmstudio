"""Magic: canvas (API 1.112, plan 43; contracts/README.md "Magic: canvas"): through Kong in fake mode, a shot made at
256 × 144 · 24 fps, then the canvas op to 144 × 256 · 30 fps: every frame rescaled so seconds stay (the shot, the
dissolve), the size snapped to 8, the History text, the shot still done with made_at (the board, the agent view),
the take's own size and fps, an fps that would make a shot shorter than a frame refused (422), the fit alone, an
undo clearing made_at; Send's plan baking only the dissolve for every fit (from 1.113 a shot is never baked for its
fit alone: the sequence takes the board's fit); then Export at the new size for each fit, the 24 fps take retimed to 30 fps keeping its seconds
(skipped with no live env that has ffmpeg). Every JSON answer is checked against openapi.yaml with
CONTRACT_SCHEMAS=1. No GPU."""

import pytest
from conftest import headers, make_client
from helpers import STUDIO, ok, wait_for
from test_magic import BOARDS
from test_magic_runs import shot
from test_timeline import TL, wait_job


@pytest.fixture(scope="module")
def uc(new_user):
    """User C: this module's boards."""
    with make_client(headers(new_user("CV")["access_token"])) as c:
        yield c


def canvas_doc() -> dict:
    return {
        "target": {"width": 256, "height": 144, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [shot("s1", 0, "a pier at dusk"), shot("s2", 24, "rain on the water")],
        "links": [],
        "transitions": [{"id": "t1", "between": ["s1", "s2"], "kind": "dissolve", "length": 12}],
        "assets": [],
        "notes": [],
    }


def bedit(c, base: str, rev: int, *ops: dict, status: int = 200, dry: bool = False) -> dict:
    body = {"base_revision": rev, "ops": list(ops)} | ({"dry_run": True} if dry else {})
    return ok(c.post(f"{base}/edits", json=body), status)


@pytest.fixture(scope="module")
def made(uc) -> tuple[str, dict]:
    """A board with both shots made at 256 × 144 · 24 fps."""
    b = ok(uc.post(BOARDS, json={"name": "Pier", "doc": canvas_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    ok(uc.post(f"{base}/run", json={"revision": 1, "lane": "shots"}), 202)
    board = wait_for(
        lambda: (
            (x := ok(uc.get(base)))
            and all(x["status"][k]["status"] == "done" for k in ("s1", "s2"))
            and x
        ),
        what="both shots' takes",
    )
    return base, board


def test_the_canvas_op(uc, made):
    base, board = made
    rev = board["revision"]
    take = board["doc"]["blocks"][0]["takes"][-1]
    t = board["takes"][take]
    assert (
        t["width"] > t["height"] > 0 and t["fps"] == 24
    )  # the echo model makes 2:1, wider than the new canvas
    assert "made_at" not in board["status"]["s1"]
    # a one-frame shot at 6 fps would be shorter than a frame: refused with its name
    r = bedit(
        uc,
        base,
        rev,
        {"op": "trim", "id": "s2", "length": 1},
        {"op": "canvas", "fps": 6},
        status=422,
    )
    assert r == {"detail": "Shot 2 is too short for 6 fps.", "op_index": 1}
    assert bedit(uc, base, rev, {"op": "canvas", "fit": "stretch"}, status=422)["detail"]
    r = bedit(
        uc, base, rev, {"op": "canvas", "width": 141, "height": 255, "fps": 30, "fit": "crop"}
    )
    d = r["board"]["doc"]
    assert d["target"] == {
        "width": 144,
        "height": 256,
        "fps": 30,
        "sample_rate": 48000,
        "fit": "crop",
    }
    assert [(x["at"], x["length"]) for x in d["blocks"]] == [(0, 30), (30, 30)]
    assert d["transitions"][0]["length"] == 15  # half a second, as before
    st = r["board"]["status"]
    assert st["s1"]["status"] == st["s2"]["status"] == "done"  # the canvas is not an input
    assert st["s1"]["made_at"] == {"width": 256, "height": 144, "fps": 24}
    revs = ok(uc.get(f"{base}/revisions", params={"limit": 1}))["revisions"]
    assert revs[0]["ops_summary"] == "Canvas 256 × 144 · 24 fps → 144 × 256 · 30 fps, crop"
    view = ok(uc.get(base, params={"view": "agent"}))
    assert view["target"]["fit"] == "crop" and view["blocks"][0]["made_at"] == {
        "width": 256,
        "height": 144,
        "fps": 24,
    }
    assert (view["blocks"][0]["at_s"], view["blocks"][0]["end_s"]) == (0, 1)
    # the fit alone
    r = bedit(uc, base, r["revision"], {"op": "canvas", "fit": "fit_width"})
    assert (
        r["board"]["doc"]["target"]["fit"] == "fit_width" and r["diff"]["blocks"]["changed"] == []
    )
    revs = ok(uc.get(f"{base}/revisions", params={"limit": 1}))["revisions"]
    assert revs[0]["ops_summary"] == "Canvas fit: fit width"
    # undo twice: the board's own canvas again, made_at gone
    once = ok(uc.post(f"{base}/undo", json={"revision": r["revision"]}))
    back = ok(uc.post(f"{base}/undo", json={"revision": once["revision"]}))
    assert back["doc"]["target"]["fps"] == 24 and "made_at" not in back["status"]["s1"]


def fitted(uc, base: str, rev: int, fit: str) -> dict:
    """The board at 144 × 256 · 30 fps with fit, and its send plan."""
    r = bedit(uc, base, rev, {"op": "canvas", "width": 144, "height": 256, "fps": 30, "fit": fit})
    plan = ok(uc.post(f"{base}/send", json={"revision": r["revision"], "dry_run": True}))["plan"]
    return r["board"] | {"plan": plan}


@pytest.mark.parametrize("fit,bakes", [("crop", 1), ("fit_width", 1), ("fit_height", 1)])
def test_send_and_export_at_a_new_canvas(uc, fit, bakes):
    b = ok(uc.post(BOARDS, json={"name": f"Pier {fit}", "doc": canvas_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    ok(uc.post(f"{base}/run", json={"revision": 1, "lane": "shots"}), 202)
    board = wait_for(
        lambda: (
            (x := ok(uc.get(base)))
            and all(x["status"][k]["status"] == "done" for k in ("s1", "s2"))
            and x
        ),
        what="both shots' takes",
    )
    board = fitted(uc, base, board["revision"], fit)
    plan = board["plan"]
    # 1.113: only the dissolve between them (its takes have no media past the cut); the sequence's fit fits the shots
    assert plan["bakes"] == bakes, plan
    if plan["host"] is None:
        pytest.skip(
            "no live env advertises media (ffmpeg): the Docker fake runner's image has none"
        )
    sent = ok(uc.post(f"{base}/send", json={"revision": board["revision"]}), 202)["send"]
    sent = wait_for(
        lambda: (
            (s := next(x for x in ok(uc.get(f"{base}/sends"))["sends"] if x["id"] == sent["id"]))
            and s["status"] in ("done", "failed")
            and s
        ),
        what="the bakes",
        timeout=240,
    )
    assert sent["status"] == "done", sent
    tl = ok(uc.get(f"{TL}/{sent['timeline_id']}"))
    assert (tl["target"]["width"], tl["target"]["height"], tl["target"]["fps"]) == (144, 256, 30)
    assert tl["target"]["fit"] == fit  # 1.113: the board's fit
    assert tl["frames"] == 60  # 2 s, as at 24 fps
    p = ok(uc.post(f"{TL}/{tl['id']}/export/plan", json={}))
    if p["host"] is None:
        pytest.skip(
            "no live env advertises media (ffmpeg): the Docker fake runner's image has none"
        )
    job = ok(uc.post(f"{TL}/{tl['id']}/export", json={"revision": tl["revision"]}), 202)
    done = wait_job(uc, job["id"])
    assert done["status"] == "succeeded", done
    out = ok(uc.get(f"{STUDIO}/takes/{done['take_id']}"))
    assert (out["width"], out["height"]) == (144, 256)
    assert (
        out["video"]["fps"] == 30 and abs(out["video"]["duration_s"] - 2) <= 1 / 30
    )  # the 24 fps takes retimed
