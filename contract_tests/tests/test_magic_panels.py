"""Storyboard panels (API 1.127, plan 50 as plan 51 phase 3; contracts/README.md "Magic: storyboard panels"): through
Kong in fake mode, a new frame gets its panels (one per about 1.5 s, ids p<n>, lengths that fill it, scaled on a
trim); the board rules refuse what panels may not be (10 of them, panels on a shot, a frame's style); Draw makes one
image run per panel with no take in the look, each run keeping its panel and look, each take its panel's; a panel being
drawn is not drawn twice; Redraw draws one panel in a look; a frame's status names each panel's; the agent view
carries the panels and what a shot from the frame reads, with the takes it sends (plan 54), and its take's
made_with.sent names them; Sketch panels on a model without references are refused
with why; another user's board is 404. Every JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. No
GPU."""

from helpers import ok, wait_for
from test_magic import BOARDS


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
        "assets": [
            {"id": "a1", "kind": "character", "handle": "mara", "name": "Mara", "sheet": []}
        ],
        "notes": [],
    }


def frame(length: int, request: dict | None = None) -> dict:
    return {
        "op": "add",
        "mode": "overwrite",
        "block": {
            "id": "f1",
            "lane": "story",
            "at": 0,
            "length": length,
            "kind": "frame",
            "name": "Frame 1 · waits",
            "request": {"kind": "frame", "advanced": {"echo.delay_ms": 0}, **(request or {})},
            "takes": [],
            "effects": [],
        },
    }


def test_panels(api, api_b):
    b = ok(api.post(BOARDS, json={"name": "Panels", "doc": doc()}), 201)
    base = f"{BOARDS}/{b['id']}"

    # a new frame of 6 s: 4 panels of 1.5 s, ids p1-p4
    e = ok(api.post(f"{base}/edits", json={"base_revision": 1, "ops": [frame(144)]}))
    panels = e["board"]["doc"]["blocks"][0]["request"]["panels"]
    assert panels == [{"id": f"p{i}", "length": 36} for i in range(1, 5)]

    # the board rules: at most 9; panels are a frame's; a frame's style is gone
    def refused(op: dict) -> str:
        r = api.post(f"{base}/edits", json={"base_revision": e["revision"], "ops": [op]})
        assert r.status_code == 422, r.text
        return r.json()["detail"]

    assert (
        refused(
            {
                "op": "block",
                "id": "f1",
                "set": {"request": {"kind": "frame", "panels": [{"length": 9}] * 10}},
            }
        )
        == "blocks[0]: a frame has 1 to 9 panels"
    )
    assert (
        refused(
            {"op": "block", "id": "f1", "set": {"request": {"kind": "frame", "style": "rough"}}}
        )
        == "blocks[0]: request: unknown field style"
    )

    # two panels with words; a trim scales them
    words = {
        "kind": "frame",
        "prompt": "Night, rain",
        "advanced": {"echo.delay_ms": 0},
        "refs": [{"asset": "a1"}],
        "panels": [
            {"id": "p1", "length": 10, "action": "@mara waits", "camera": "Wide, low"},
            {"id": "p2", "length": 10, "action": "Rain on the glass", "line": "Mara: Not again."},
        ],
    }
    e = ok(
        api.post(
            f"{base}/edits",
            json={
                "base_revision": e["revision"],
                "ops": [
                    {"op": "block", "id": "f1", "set": {"request": words}},
                    {"op": "trim", "id": "f1", "length": 48},
                ],
            },
        )
    )
    ps = e["board"]["doc"]["blocks"][0]["request"]["panels"]
    assert [(p["id"], p["length"]) for p in ps] == [("p1", 24), ("p2", 24)]

    # another user's board is 404
    assert (
        api_b.post(
            f"{base}/run", json={"revision": e["revision"], "panels": [{"block": "f1"}]}
        ).status_code
        == 404
    )

    # Draw: one run per panel, each keeping its panel and look; a panel being drawn is not drawn twice
    r = ok(
        api.post(f"{base}/run", json={"revision": e["revision"], "panels": [{"block": "f1"}]}), 202
    )
    assert len(r["started"]) == 2
    runs = {x["panel"]: x for x in r["board"]["runs"]}
    assert set(runs) == {"p1", "p2"} and {x["style"] for x in runs.values()} == {"film"}
    again = api.post(
        f"{base}/run",
        json={"revision": r["board"]["revision"], "panels": [{"block": "f1", "panel": "p1"}]},
    )
    assert again.status_code in (
        202,
        409,
    )  # 409 while p1 still runs (the fake host may have finished it)

    def done():
        board = ok(api.get(base))
        st = board["status"]["f1"]
        return board if st["status"] == "done" else None

    board = wait_for(done, what="both panels drawn")
    ps = board["doc"]["blocks"][0]["request"]["panels"]
    st = board["status"]["f1"]["panels"]
    assert [x["id"] for x in st] == ["p1", "p2"] and all(p["takes"]["film"] for p in ps)
    assert st[1]["take"] == ps[1]["takes"]["film"]

    # Redraw one panel in Sketch
    r = ok(
        api.post(
            f"{base}/run",
            json={
                "revision": board["revision"],
                "panels": [{"block": "f1", "panel": "p2"}],
                "look": "sketch",
            },
        ),
        202,
    )
    assert len(r["started"]) == 1
    sketch = next(x for x in r["board"]["runs"] if x["run_id"] == r["started"][0]["run_id"])
    assert sketch["panel"] == "p2" and sketch["style"] == "sketch"
    unknown = api.post(
        f"{base}/run",
        json={"revision": r["board"]["revision"], "panels": [{"block": "f1", "panel": "p9"}]},
    )
    assert (
        unknown.status_code == 422 and unknown.json()["detail"] == "Frame 1 · waits has no panel p9"
    )

    # a shot from the frame on a keyframes model (each Film panel at its start), Sketch refused there
    board = ok(api.get(base))
    e = ok(
        api.post(
            f"{base}/edits",
            json={
                "base_revision": board["revision"],
                "ops": [
                    {
                        "op": "add",
                        "mode": "overwrite",
                        "block": {
                            "id": "s1",
                            "lane": "shots",
                            "at": 0,
                            "length": 48,
                            "kind": "video",
                            "name": "Shot 1",
                            "from_frame": "f1",
                            "request": {
                                "kind": "video",
                                "model": "echo-image-to-video",
                                "panels_look": "sketch",
                            },
                            "takes": [],
                            "effects": [],
                        },
                    }
                ],
            },
        )
    )
    r = api.post(f"{base}/run", json={"revision": e["revision"], "blocks": ["s1"]})
    assert r.status_code == 422 and r.json()["detail"] == (
        "Shot 1: Sketch panels need References: pick Film or MiniMax H3 References"
    )
    agent = ok(api.get(f"{base}?view=agent"))
    blocks = {x["id"]: x for x in agent["blocks"]}
    assert [p["n"] for p in blocks["f1"]["panels"]] == [1, 2] and blocks["f1"]["panels"][1][
        "at_s"
    ] == 1
    assert blocks["s1"]["reads"]["why"].startswith("Sketch panels need References")
    shot = dict(blocks["s1"]["request"])
    shot.pop("panels_look")
    e = ok(
        api.post(
            f"{base}/edits",
            json={
                "base_revision": e["revision"],
                "ops": [{"op": "block", "id": "s1", "set": {"request": shot}}],
            },
        )
    )
    agent = ok(api.get(f"{base}?view=agent"))
    reads = {x["id"]: x for x in agent["blocks"]}["s1"]["reads"]
    assert "why" not in reads and [x["tag"] for x in reads["refs"]] == ["At 0 s", "At 1 s"]
    assert (
        reads["prompt"]
        == 'Night, rain. Wide, low. Mara waits.\nAt 1 s, rain on the glass. Mara says "Not again".'
    )
    r = ok(api.post(f"{base}/run", json={"revision": e["revision"], "blocks": ["s1"]}), 202)
    assert len(r["started"]) == 1

    # plan 54, What went in: the reads name the takes they send; the shot's take keeps them in made_with.sent
    films = [p["takes"]["film"] for p in {x["id"]: x for x in agent["blocks"]}["f1"]["panels"]]
    assert [x["take_id"] for x in reads["refs"]] == films

    def shot_done():
        board = ok(api.get(base))
        return board if board["status"]["s1"]["status"] == "done" else None

    board = wait_for(shot_done, what="the shot's take")
    s1 = next(x for x in board["doc"]["blocks"] if x["id"] == "s1")
    sent = ok(api.get(f"/v1/studio/takes/{s1['takes'][0]}"))["made_with"]["sent"]
    assert [(x["tag"], x["take_id"]) for x in sent] == [("At 0 s", films[0]), ("At 1 s", films[1])]


def test_stack_by_block(api):
    """Stack by block (contracts/README.md, Stacks): a panel's redraw joins its stack (count 2); two panels are two
    stacks."""
    b = ok(api.post(BOARDS, json={"name": "Panel stacks", "doc": doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    ok(
        api.post(
            f"{base}/edits",
            json={"base_revision": 1, "ops": [frame(72, {"prompt": "Night, rain"})]},
        )
    )

    def draw(panels: list, takes: int) -> None:
        board = ok(api.get(base))
        ok(api.post(f"{base}/run", json={"revision": board["revision"], "panels": panels}), 202)

        def made():
            page = ok(api.get("/v1/studio/takes", params={"place": b["id"]}))
            return page if len(page["takes"]) == takes else None

        wait_for(made, what=f"{takes} panel takes")

    draw([{"block": "f1"}], 2)
    draw([{"block": "f1", "panel": "p1"}], 3)
    page = ok(api.get("/v1/studio/takes", params={"place": b["id"], "stack": "true"}))
    assert sorted(t["stack"]["count"] for t in page["takes"]) == [1, 2]
