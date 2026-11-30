"""Upscale in Magic (API 1.124, contracts/README.md "Upscale: Magic"; plan 48 phase 2) on the fake stack: a shot's
Upscale… as its board run (the plan with the canvas first, upscale_of, its take joining and showing on the block,
the reuse key pinning instead of running again), and Draft, then upscale: one Run makes the draft at the draft size
and, when it succeeds, its upscale to the canvas (the two steps, made_at on the draft, none on the final take)."""

from helpers import STUDIO, ok, wait_for, wait_run
from test_magic import BOARDS
from test_magic_runs import shot


def board_doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [shot("s1", 0, "a lamb in the rain"), shot("s2", 24, "a shepherd")],
        "links": [],
        "transitions": [],
        "assets": [],
        "notes": [],
    }


def revision(api, base: str) -> int:
    return ok(api.get(base))["revision"]


def test_upscale_a_shot_on_the_board(api, api_b):
    b = ok(api.post(BOARDS, json={"name": "Upscale", "doc": board_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    wait_run(
        api,
        ok(api.post(f"{base}/run", json={"revision": 1, "blocks": ["s1"]}), 202)["started"][0][
            "run_id"
        ],
    )
    board = wait_for(
        lambda: (x := ok(api.get(base)))["status"]["s1"]["status"] == "done" and x, what="the shot"
    )
    take = board["doc"]["blocks"][0]["takes"][0]

    path = f"{base}/blocks/s1/upscale"
    plan = ok(api.post(path, json={"revision": revision(api, base), "plan": True}))
    assert plan["sizes"][0]["size"] == "canvas" and (plan["width"], plan["height"]) == (1280, 720)
    r = api.post(f"{base}/blocks/s2/upscale", json={"revision": revision(api, base)})
    assert r.status_code == 422 and r.json()["detail"] == "Shot 2 has no take yet"
    assert api_b.post(path, json={"revision": revision(api, base)}).status_code == 404
    r = api.post(f"{STUDIO}/takes/{take}/upscale", json={"size": "canvas"})
    assert r.status_code == 422 and r.json()["detail"] == "canvas is a board's size"

    started = ok(api.post(path, json={"revision": revision(api, base)}), 202)
    run_id = started["started"][0]["run_id"]
    done = wait_run(api, run_id)
    assert done["status"] == "succeeded" and done["workflow_id"] == "echo-upscale", done.get(
        "error"
    )
    upscaled = done["outputs"][0]["take_id"]
    board = wait_for(lambda: (x := ok(api.get(base)))["doc"]["blocks"][0]["takes"][-1] == upscaled and x,
                     what="the upscaled take on the shot")  # fmt: skip
    assert any(r["run_id"] == run_id and r.get("upscale_of") == take for r in board["runs"])
    assert board["status"]["s1"]["status"] == "done" and "made_at" not in board["status"]["s1"]

    # the same key again (the take shown again): nothing runs, its take is pinned
    pin = [{"op": "block", "id": "s1", "set": {"pinned": take}}]
    ok(api.post(f"{base}/edits", json={"base_revision": revision(api, base), "ops": pin}))
    again = ok(api.post(path, json={"revision": revision(api, base)}), 202)
    assert again["started"] == [] and again["board"]["doc"]["blocks"][0]["pinned"] == upscaled


def test_draft_then_upscale_in_one_run(api):
    b = ok(api.post(BOARDS, json={"name": "Draft", "doc": board_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    ops = [{"op": "canvas", "draft": {"height": 480, "model": "3b"}},
           {"op": "block", "id": "s2", "set": {"draft": {"off": True}}}]  # fmt: skip
    edited = ok(api.post(f"{base}/edits", json={"base_revision": 1, "ops": ops}))
    assert edited["revision"] == 2
    plan = ok(api.post(f"{base}/plan", json={"blocks": ["s1", "s2"]}))
    assert [p.get("steps") for p in plan["blocks"]] == [2, None]

    started = ok(api.post(f"{base}/run", json={"revision": 2, "blocks": ["s1"]}), 202)
    draft = started["started"][0]["run_id"]
    assert started["board"]["status"]["s1"].get("step") == "draft"
    made = wait_run(api, draft)
    assert made["status"] == "succeeded", made.get("error")
    assert made["outputs"][0]["height"] < 720  # the draft's size on the model's grid

    board = wait_for(
        lambda: (
            (x := ok(api.get(base)))["status"]["s1"]["status"] == "done"
            and any(r.get("upscale_of") for r in x["runs"])
            and x
        ),
        what="the draft's upscale",
        timeout=60,
    )
    runs = [r for r in board["runs"] if r["block"] == "s1"]
    assert runs[0].get("draft") is True and runs[-1]["upscale_of"] == made["outputs"][0]["take_id"]
    final = runs[-1]["takes"][0]
    blk = board["doc"]["blocks"][0]
    assert blk["takes"][-1] == final and board["takes"][final]["width"] == 1280
    assert "made_at" not in board["status"]["s1"]


def test_a_stale_draft_queues_no_upscale(api):
    doc = board_doc()
    doc["blocks"][0]["request"]["advanced"] = {
        "video.delay_ms": 3000
    }  # time to edit while the draft runs
    b = ok(api.post(BOARDS, json={"name": "Stale", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    ops = [{"op": "canvas", "draft": {"height": 480, "model": "3b"}}]
    ok(api.post(f"{base}/edits", json={"base_revision": 1, "ops": ops}))
    draft = ok(api.post(f"{base}/run", json={"revision": 2, "blocks": ["s1"]}), 202)["started"][0][
        "run_id"
    ]
    ops = [
        {
            "op": "block",
            "id": "s1",
            "set": {"request": {**doc["blocks"][0]["request"], "prompt": "a lamb, sun"}},
        }
    ]
    ok(api.post(f"{base}/edits", json={"base_revision": 2, "ops": ops}))
    assert wait_run(api, draft)["status"] == "succeeded"

    board = wait_for(
        lambda: (x := ok(api.get(base)))["status"]["s1"].get("error") and x, what="the refusal"
    )
    assert board["status"]["s1"]["error"] == "Upscale: the inputs changed"
    assert not any(r.get("upscale_of") for r in board["runs"])
