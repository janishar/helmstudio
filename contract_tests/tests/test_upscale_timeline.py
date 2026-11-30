"""Upscale in the Timeline and Export (API 1.124, contracts/README.md "Upscale: the Timeline and Export"; plan 48
phase 3) on the fake stack: a clip's take upscaled to the sequence's canvas (the take route's timeline: canvas first,
the run in the sequence's session), Use on clip (replace takes an upscale of the clip's own take), the export plan's
below_canvas, and Upscale them first: the export waits for the upscales, replaces the takes in one revision and
exports at it."""

from helpers import STUDIO, ok, wait_for, wait_run
from test_magic import BOARDS
from test_magic_runs import shot
from test_timeline import wait_job


def small_take(api) -> str:
    """A fake shot's video take at 512×256 (a board at that canvas)."""
    doc = {
        "target": {"width": 512, "height": 256, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [shot("s1", 0, "a fox in the snow")],
        "links": [],
        "transitions": [],
        "assets": [],
        "notes": [],
    }
    b = ok(api.post(BOARDS, json={"name": "Small", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    started = ok(api.post(f"{base}/run", json={"revision": 1, "blocks": ["s1"]}), 202)
    wait_run(api, started["started"][0]["run_id"])
    board = wait_for(
        lambda: (x := ok(api.get(base)))["status"]["s1"]["status"] == "done" and x, what="the shot"
    )
    return board["doc"]["blocks"][0]["takes"][0]


def big_sequence(api, takes: list[str]) -> dict:
    """A sequence of takes at a canvas of 1024×512 (revision 2)."""
    tl = ok(api.post(f"{STUDIO}/timelines", json={"take_ids": takes}), 201)
    ops = [{"op": "canvas", "width": 1024, "height": 512}]
    return ok(
        api.post(f"{STUDIO}/timelines/{tl['id']}/edits", json={"base_revision": 1, "ops": ops})
    )["timeline"]


def test_upscale_a_clip_and_use_it_on_the_clip(api, api_b):
    take = small_take(api)
    tl = big_sequence(api, [take])
    clip = tl["tracks"][0]["clips"][0]["id"]
    path, at = f"{STUDIO}/takes/{take}/upscale", {"timeline_id": tl["id"]}

    plan = ok(api.post(path, json={"size": "canvas", "timeline": at, "plan": True}))
    assert plan["sizes"][0]["size"] == "canvas" and (plan["width"], plan["height"]) == (1024, 512)
    r = api.post(path, json={"size": "canvas"})
    assert r.status_code == 422 and r.json()["detail"] == "canvas is a board's size"
    assert (
        api_b.post(path, json={"size": "canvas", "timeline": at, "plan": True}).status_code == 404
    )

    run = ok(api.post(path, json={"size": "canvas", "timeline": at}), 202)
    assert run["session_id"] == ok(api.get(f"{STUDIO}/timelines/{tl['id']}"))["session_id"]
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded" and done["workflow_id"] == "echo-upscale", done.get(
        "error"
    )
    upscaled = done["outputs"][0]["take_id"]

    # Use on clip: the replace edit takes the clip's take's upscale, its upscale_of named
    op = {"op": "replace", "clip": clip, "take_id": upscaled}
    edited = ok(
        api.post(f"{STUDIO}/timelines/{tl['id']}/edits", json={"base_revision": 2, "ops": [op]})
    )
    c = edited["timeline"]["tracks"][0]["clips"][0]
    assert c["take_id"] == upscaled and upscaled in c["alternatives"]
    assert edited["timeline"]["takes"][upscaled]["upscale_of"] == take


def test_export_upscales_them_first(api):
    a, b = small_take(api), small_take(api)
    tl = big_sequence(api, [a, b])
    base = f"{STUDIO}/timelines/{tl['id']}"
    clips = [c["id"] for c in tl["tracks"][0]["clips"]]

    plan = ok(api.post(f"{base}/export/plan", json={}))
    below = plan["below_canvas"]
    assert [x["clip"] for x in below] == clips and all(x["seconds"] > 0 for x in below), below
    assert (below[0]["width"], below[0]["height"]) == (512, 256)

    job = ok(api.post(f"{base}/export", json={"revision": 2, "upscale": {"model": "3b"}}), 202)
    assert job["status"] == "queued" and job["upscale"]["waiting"] is True
    assert [r["clip"] for r in job["upscale"]["runs"]] == clips
    for r in job["upscale"]["runs"]:
        assert wait_run(api, r["run_id"])["status"] == "succeeded"
    job = wait_job(api, job["id"])
    assert job["status"] == "succeeded", job.get("failure")
    assert job["upscale"]["waiting"] is False and job["revision"] == 3

    now = ok(api.get(base))
    assert now["revision"] == 3 and now["can_undo"]
    for c in now["tracks"][0]["clips"]:
        assert now["takes"][c["take_id"]].get("upscale_of") in (a, b)
    assert ok(api.post(f"{base}/export/plan", json={}))["below_canvas"] == []
