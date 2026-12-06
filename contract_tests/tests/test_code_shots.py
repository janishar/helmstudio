"""Code shots, the render path (API 1.136, plan 59 phase 1; contracts/README.md "Code shots") on the fake runner's
echo-code: a code template is listed for Create (plan 59 phase 3), a user's copy never; a client never sets a bundle,
on a run or a plan, for its own key or another user's; the options, size, fps and length rules; a fake code shot is
made in two chunks with chunk progress on the run and the stream and becomes a video take; a chunk made to fail fails
the run with its number."""

from helpers import STUDIO, detail, new_session, ok, run_events, start_run, take_of_run, wait_run

KEY = "u/{owner}/code/3c9a7e21-5d4b-4f6a-8b1c-9e2d7f0a4b35/bundle.zip"


def test_a_code_template_is_listed_for_create(api):
    # plan 59 phase 3: Create's Code (the fake echo-code here), under Video; never a user's copy
    ids = [w["id"] for w in ok(api.get(f"{STUDIO}/workflows"))["workflows"]]
    assert "echo-code" in ids and "echo" in ids
    video = ok(api.get(f"{STUDIO}/workflows", params={"media": "video"}))["workflows"]
    assert "echo-code" in [w["id"] for w in video]
    assert "echo-code" not in [
        w["id"] for w in ok(api.get(f"{STUDIO}/workflows", params={"media": "image"}))["workflows"]
    ]
    assert "echo-code" not in [
        w["id"] for w in ok(api.get(f"{STUDIO}/workflows", params={"source": "mine"}))["workflows"]
    ]
    wf = ok(api.get(f"{STUDIO}/workflows/echo-code"))
    assert wf["id"] == "echo-code" and wf["media"] == "video"


def test_a_client_never_sets_the_bundle(api, user_a):
    sid = new_session(api, "Code shot")["id"]
    other = "2b8f0c1d-6e4a-4f9b-8c3d-1a5e7f9b2c64"
    for key in (KEY.format(owner=user_a["user"]["id"]), KEY.format(owner=other), 7):
        body = {"workflow_id": "echo-code", "inputs": {"render.bundle": key}}
        assert (
            detail(api.post(f"{STUDIO}/sessions/{sid}/runs", json=body), 422)
            == "bundle: set by studio"
        )
        assert detail(api.post(f"{STUDIO}/runs/plan", json=body), 422) == "bundle: set by studio"
    assert ok(api.get(f"{STUDIO}/sessions/{sid}/runs"))["runs"] == []


def test_options_size_fps_and_length_are_checked(api):
    sid = new_session(api, "Code shot rules")["id"]
    for inputs, want in (
        (
            {"render.options": {"palette": {"nested": 1}}},
            "render.options: must be a flat map of up to 12 option names to values",
        ),
        (
            {"render.options": {"take_id": "x"}},
            "render.options: must be a flat map of up to 12 option names to values",
        ),
        ({"render.fps": 50}, "render.fps: must be one of 24, 25, 30, 60"),
        (
            {"render.width": 1921, "render.height": 1080},
            "render: 1921 × 1080: even sides only",
        ),
        (
            {"render.width": 3840, "render.height": 3840},
            "render: 3840 × 3840 is over 3840 × 2160 pixels",
        ),
        ({"render.frames": 24}, "render.frames: must be between 48 and 72000"),
        ({"render.fps": 60, "render.frames": 100}, "render: Under 2 s"),
        ({"render.frames": 28801}, "render: Over 20 min"),
    ):
        body = {"workflow_id": "echo-code", "inputs": inputs}
        assert detail(api.post(f"{STUDIO}/sessions/{sid}/runs", json=body), 422) == want, inputs


def test_a_fake_code_shot_is_made_in_two_chunks(api, user_a):
    sid = new_session(api, "Code shot made")["id"]
    run = start_run(api, sid, {"render.options": {"title": "Hello"}}, workflow_id="echo-code")
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done
    progress = [e["data"] for e in run_events(api, sid, run["id"]) if e["type"] == "progress"]
    chunked = [p for p in progress if "chunk" in p]
    assert [p["chunk"] for p in chunked] == [{"k": 1, "of": 2}, {"k": 2, "of": 2}]
    prefix = f"u/{user_a['user']['id']}/code/{run['id']}/chunks/"
    assert [(c["k"], c["key"]) for c in chunked[-1]["chunks_done"]] == [
        (1, prefix + "1.mp4"),
        (2, prefix + "2.mp4"),
    ]
    assert (
        all(p["phase_id"] == "render" for p in chunked)
        and chunked[-1]["phase"] == "render chunk 2/2 · 96/96"
    )
    assert (
        done["progress"]["chunk"] == {"k": 2, "of": 2} and len(done["progress"]["chunks_done"]) == 2
    )
    (out,) = done["outputs"]
    assert (out["kind"], out["width"], out["height"]) == ("video", 1280, 720)
    assert (out["video"]["frames"], out["video"]["fps"], out["video"]["has_audio"]) == (
        96,
        24,
        False,
    )
    take = take_of_run(api, run["id"])
    assert take["kind"] == "video" and take["made_with"]["workflow_id"] == "echo-code"


def test_a_chunk_made_to_fail_fails_the_run_with_its_number(api):
    sid = new_session(api, "Code shot fails")["id"]
    run = start_run(api, sid, {"render.fail_chunk": 2}, workflow_id="echo-code")
    done = wait_run(api, run["id"])
    assert (done["status"], done["error"]) == ("failed", "render: Chunk 2 failed: made to fail")
    assert [c["k"] for c in done["progress"]["chunks_done"]] == [1]
