"""Slow-mo fill (API 1.168, contracts/README.md "Slow-mo"; plan 79) on the fake stack (echo-fill): a clip slowed with
frames renders a fill version from its original after the edit; the sequence lists it in fills (running, then ready
and current), the take carries fill_of and fill and stays out of the Gallery's grid; a new length is a new version, the
old one stays until Delete unused; deleting the version in use puts the clip back on Original; frames on an image or a
clip at 1× is frames_clip; the route's plan and its refusals; a Magic shot slowed with frames."""

from helpers import STUDIO, ok, wait_for, wait_run
from test_magic import BOARDS
from test_magic_runs import shot
from test_upscale_timeline import small_take


def sequence(api, take: str) -> tuple[dict, str, float]:
    tl = ok(api.post(f"{STUDIO}/timelines", json={"take_ids": [take]}), 201)
    return tl, tl["tracks"][0]["clips"][0]["id"], tl["takes"][take]["video"]["duration_s"]


def edit(api, tl: dict, *ops) -> dict:
    return ok(
        api.post(
            f"{STUDIO}/timelines/{tl['id']}/edits",
            json={"base_revision": tl["revision"], "ops": list(ops)},
        )
    )["timeline"]


def ready(api, tl_id: str, clip: str) -> dict:
    return wait_for(
        lambda: (
            (t := ok(api.get(f"{STUDIO}/timelines/{tl_id}")))
            and any(
                f["current"] and f["state"] == "ready" for f in t.get("fills", {}).get(clip, [])
            )
            and t
        ),
        what="the fill version",
    )


def test_a_slowed_clip_renders_a_fill_version_from_its_original(api, api_b):
    take = small_take(api)
    tl, clip, d = sequence(api, take)
    tl = edit(
        api, tl, {"op": "set", "clip": clip, "speed": "fill", "hold": 2 * d, "frames": "rife"}
    )
    c = tl["tracks"][0]["clips"][0]
    assert c["frames"] == "rife" and c["take_id"] == take, c
    (f,) = tl["fills"][clip]
    assert f["state"] in ("waiting", "running") and f["current"] and f["take_id"] is None
    assert f["model"] == "rife" and f["frames"] == round(2 * d * 24) and f["rate"] == 0.5

    tl = ready(api, tl["id"], clip)
    (f,) = tl["fills"][clip]
    fill = f["take_id"]
    assert f["used"] and f["bytes"] > 0 and tl["takes"][fill]["fill_of"] == take
    t = ok(api.get(f"{STUDIO}/takes/{fill}"))
    assert (
        t["fill_of"] == take and t["fill"]["model"] == "rife" and t["fill"]["frames"] == f["frames"]
    )
    assert t["video"]["frames"] == f["frames"]
    grid = ok(api.get(f"{STUDIO}/takes", params={"limit": 100}))["takes"]
    assert fill not in [x["id"] for x in grid] and take in [x["id"] for x in grid]
    agent = ok(api.get(f"{STUDIO}/timelines/{tl['id']}", params={"view": "agent"}))
    assert agent["fills"][clip][0]["take_id"] == fill
    assert api_b.get(f"{STUDIO}/takes/{fill}").status_code == 404

    # a new length is a new version from the original; the old one stays, unused, until Delete unused
    tl = edit(api, tl, {"op": "set", "clip": clip, "hold": 3 * d})
    assert tl["tracks"][0]["clips"][0]["frames"] == "rife"
    tl = ready(api, tl["id"], clip)
    fills = tl["fills"][clip]
    assert len(fills) == 2 and [x["used"] for x in fills] == [True, False], fills
    assert fills[0]["take_id"] != fill and fills[1]["take_id"] == fill
    gone = ok(api.delete(f"{STUDIO}/takes/{take}/fills", params={"unused": "true"}))
    assert gone["deleted"] == 1 and gone["bytes"] == fills[1]["bytes"]
    assert api.get(f"{STUDIO}/takes/{fill}").status_code == 404
    assert ok(api.delete(f"{STUDIO}/takes/{take}/fills", params={"unused": "true"})) == {
        "deleted": 0,
        "bytes": 0,
    }
    assert api.delete(f"{STUDIO}/takes/{take}/fills").status_code == 422

    # deleting the version in use puts the clip back on Original (a new revision)
    rev = ok(api.get(f"{STUDIO}/timelines/{tl['id']}"))["revision"]
    assert api.delete(f"{STUDIO}/takes/{fills[0]['take_id']}").status_code == 204
    now = ok(api.get(f"{STUDIO}/timelines/{tl['id']}"))
    assert now["revision"] == rev + 1 and "frames" not in now["tracks"][0]["clips"][0]
    assert now["tracks"][0]["clips"][0]["take_id"] == take


def test_frames_is_for_a_slowed_video_clip(api):
    take = small_take(api)
    tl, clip, d = sequence(api, take)
    r = api.post(
        f"{STUDIO}/timelines/{tl['id']}/edits",
        json={"base_revision": 1, "ops": [{"op": "set", "clip": clip, "frames": "gimm"}]},
    )
    assert r.status_code == 422 and r.json()["code"] == "frames_clip", r.text
    tl = edit(
        api, tl, {"op": "set", "clip": clip, "speed": "fill", "hold": 2 * d, "frames": "gimm"}
    )
    back = edit(api, tl, {"op": "set", "clip": clip, "hold": d})  # 1×: the original plays
    assert "frames" not in back["tracks"][0]["clips"][0]
    assert not any(f["current"] for f in back.get("fills", {}).get(clip, []))


def test_stop_retry_and_versions_of_a_clip_not_slowed(api):
    take = small_take(api)
    tl, clip, d = sequence(api, take)
    slow = {"op": "set", "clip": clip, "speed": "fill", "hold": 2 * d, "frames": "rife"}
    dry = ok(
        api.post(
            f"{STUDIO}/timelines/{tl['id']}/edits",
            json={"base_revision": tl["revision"], "ops": [slow], "dry_run": True},
        )
    )
    assert any(w.startswith(f"{clip}: slow-mo RIFE renders") for w in dry["warnings"]), dry

    # Stop: the run ends and the clip stays on Original; later edits start nothing
    tl = edit(api, tl, slow)
    (f,) = tl["fills"][clip]
    ok(api.post(f"{STUDIO}/runs/{f['run_id']}/cancel"), 202)
    now = ok(api.get(f"{STUDIO}/timelines/{tl['id']}"))
    assert "frames" not in now["tracks"][0]["clips"][0] and not now.get("fills", {}).get(clip)
    now = edit(api, now, {"op": "set", "clip": clip, "fit": "crop"})
    assert not now.get("fills", {}).get(clip)

    # naming frames again renders; a fill version is never filled again (fills never stack)
    tl = ready(api, edit(api, now, {"op": "set", "clip": clip, "frames": "rife"})["id"], clip)
    (f,) = tl["fills"][clip]
    fill = f["take_id"]
    assert f["uses"] == 1
    r = api.post(
        f"{STUDIO}/takes/{fill}/fill",
        json={"in": 0, "out": d, "frames": round(4 * d * 24), "fps": 24, "model": "rife"},
    )
    assert r.status_code == 422 and r.json()["detail"] == "Not a video", r.text

    # back to 1×: its versions stay listed (Delete unused reachable); the original's delete takes them along
    back = edit(api, tl, {"op": "set", "clip": clip, "hold": d})
    (f,) = back["fills"][clip]
    assert f["take_id"] == fill and not f["current"] and not f["used"] and f["uses"] == 0
    assert api.delete(f"{STUDIO}/takes/{take}").status_code == 204
    assert api.get(f"{STUDIO}/takes/{fill}").status_code == 404


def test_the_fill_route_plans_runs_and_refuses(api, api_b):
    take = small_take(api)
    tl, _, d = sequence(api, take)
    path = f"{STUDIO}/takes/{take}/fill"
    span = {"in": 0, "out": d, "frames": round(2 * d * 24), "fps": 24}
    plan = ok(api.post(path, json=span | {"plan": True}))
    assert [m["model"] for m in plan["models"]] == ["rife", "gimm"] and plan["frames"] == span[
        "frames"
    ]
    assert all(m["reason"] is None and m["present"] and m["seconds"] > 0 for m in plan["models"])
    run = ok(api.post(path, json=span | {"model": "gimm", "timeline_id": tl["id"]}), 202)
    assert run["session_id"] == ok(api.get(f"{STUDIO}/timelines/{tl['id']}"))["session_id"]
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded" and done["workflow_id"] == "echo-fill", done.get("error")
    for body, detail in [
        (span | {"model": "rife", "frames": round(d * 24)}, "Not slower"),
        (span | {"model": "rife", "out": 21, "frames": 1000}, "Over 20 s"),
    ]:
        r = api.post(path, json=body)
        assert r.status_code == 422 and r.json()["detail"].startswith(detail), r.text
    assert api.post(path, json=span).status_code == 422  # model is required
    assert api_b.post(path, json=span | {"plan": True}).status_code == 404


def test_a_magic_shot_slowed_with_frames(api):
    doc = {
        "target": {"width": 512, "height": 256, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [shot("s1", 0, "a fox in the snow")],
        "links": [],
        "transitions": [],
        "assets": [],
        "notes": [],
    }
    b = ok(api.post(BOARDS, json={"name": "Slow", "doc": doc}), 201)
    base = f"{BOARDS}/{b['id']}"
    started = ok(api.post(f"{base}/run", json={"revision": 1, "blocks": ["s1"]}), 202)
    wait_run(api, started["started"][0]["run_id"])
    board = wait_for(
        lambda: (x := ok(api.get(base)))["status"]["s1"]["status"] == "done" and x, what="the shot"
    )
    take = board["doc"]["blocks"][0]["takes"][0]
    length = round(board["takes"][take]["duration_s"] * 24 * 2)  # 0.5×
    ops = [
        {"op": "trim", "id": "s1", "length": length},
        {"op": "block", "id": "s1", "set": {"speed": "fill", "frames": "gimm"}},
    ]
    r = ok(api.post(f"{base}/edits", json={"base_revision": board["revision"], "ops": ops}))
    assert r["board"]["doc"]["blocks"][0]["frames"] == "gimm"
    board = wait_for(
        lambda: (
            (x := ok(api.get(base)))
            and any(
                f["state"] == "ready" and f["current"] for f in x.get("fills", {}).get("s1", [])
            )
            and x
        ),
        what="the shot's fill version",
    )
    (f,) = board["fills"]["s1"]
    assert (
        f["model"] == "gimm"
        and f["frames"] == length
        and board["takes"][f["take_id"]]["fill_of"] == take
    )
