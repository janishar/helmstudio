"""Upscale (API 1.124, contracts/README.md "Upscale"; plan 48) on the fake stack: a video take's plan (the sizes from
its aspect with their reasons, both models' time and peak, Tiles: Auto), the run of echo-upscale at the resolved size,
its take titled after the original with its new size, its parents and report; the refusals; an upscale workflow is
never a take's use nor listed."""

import json

from helpers import STUDIO, new_session, ok, start_run, wait_run

VIDEO = {"video.steps": 1, "video.delay_ms": 0, "prompt.text": "a fox at dusk", "canvas.width": 1024,
         "canvas.height": 576, "duration.frames": 49}  # fmt: skip


def a_video(api) -> str:
    session = new_session(api, "Contract upscale")
    made = wait_run(api, start_run(api, session["id"], VIDEO, "echo-video")["id"])
    return made["outputs"][0]["take_id"]


def test_plan_then_upscale_a_video_take(api):
    video = a_video(api)
    path = f"{STUDIO}/takes/{video}/upscale"
    plan = ok(api.post(path, json={"size": "720p", "plan": True}))
    assert [(s["size"], s["width"], s["height"], s["reason"]) for s in plan["sizes"]] == [
        ("720p", 1280, 720, None),
        ("1080p", 1920, 1080, None),
        ("2x", 2048, 1152, None),
    ]
    assert (
        plan["width"] == 1280
        and plan["height"] == 720
        and plan["model"] == "3b"
        and plan["tiles"] == "off"
    )
    assert plan["fits"] and plan["reason"] is None and plan["frames"] == 49 and plan["chunks"] == 1
    assert [m["model"] for m in plan["models"]] == ["3b", "7b"] and all(
        m["present"] for m in plan["models"]
    )
    assert plan["models"][1]["peak_gb"] > plan["models"][0]["peak_gb"]
    # 1080p is above the measured 1280×736: Auto turns tiles on
    assert ok(api.post(path, json={"size": "1080p", "plan": True}))["tiles"] == "on"

    run = ok(api.post(path, json={"size": "720p"}), 202)
    assert run["workflow_id"] == "echo-upscale"
    assert run["inputs"]["upscale.width"] == 1280 and run["inputs"]["upscale.tiles"] == "off"
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done.get("error")
    report = json.loads(done["resolved"]["texts"]["upscale.report"])
    assert report["size"] == [1280, 720] and report["frames"] == 49
    take = ok(api.get(f"{STUDIO}/takes/{done['outputs'][0]['take_id']}"))
    original = ok(api.get(f"{STUDIO}/takes/{video}"))
    assert take["title"] == original["title"] + " · 1280×720"
    assert take["width"] == 1280 and take["height"] == 720 and video in take["parents"]
    assert take["made_with"]["workflow_id"] == "echo-upscale"
    uses = ok(api.get(f"{STUDIO}/takes/{video}/uses"))["uses"]
    assert all("upscale" not in u["workflow_id"] for u in uses), uses
    listed = [w["id"] for w in ok(api.get(f"{STUDIO}/workflows"))["workflows"]]
    assert "echo-upscale" not in listed


def test_upscale_refusals(api, api_b):
    video = a_video(api)
    path = f"{STUDIO}/takes/{video}/upscale"
    assert api_b.post(path, json={"size": "2x"}).status_code == 404  # another user's take
    assert api.post(f"{STUDIO}/takes/not-a-uuid/upscale", json={"size": "2x"}).status_code == 404
    for body, detail in [
        ({"size": "4k"}, "size must be canvas, 720p, 1080p, 2x or {width, height}"),
        (
            {"size": {"width": 1004, "height": 576}},
            "width and height must be 16-4096, multiples of 8",
        ),
        ({"size": "2x", "model": "1b"}, "model must be 3b, 7b, anime, general or natural"),
        ({"size": {"width": 512, "height": 288}}, "Already 1024×576 or bigger"),
        ({"size": "1080p", "tiles": "off"}, "Untiled is measured up to 1280×736: tiles on"),
    ]:
        r = api.post(path, json=body)
        assert r.status_code == 422 and r.json()["detail"] == detail, (body, r.text)
