"""Models: off (API 1.161, plan 70; contracts/README.md "Models: off"): a user's own switch for the echo model. Off,
it is `off: true` in the models list, left out of workflows (kept with off=include), the offers, Magic's kinds and the
guides; runs, batches, Magic's run_blocks, a Mixer regenerate and a batch Again refuse with 409 `Echo (fake) is off`;
a queued run still finishes; another user is unaffected; DELETE turns it back on. Its own user, so no other test sees
the switch; it unloads the fake host's echo, so it runs with the serial tests. Fake mode."""

import pytest
from conftest import headers, make_client
from helpers import QUICK, STUDIO, detail, new_session, ok, start_run, wait_run
from test_batches import BATCHES, lines, submit, wait_batch
from test_magic import BOARDS
from test_mixer_regen import stem_mix

OFF = f"{STUDIO}/models/echo/off"
IS_OFF = "Echo (fake) is off"
LONGER = {"prompt.text": "a long fox", "echo.steps": 15, "echo.delay_ms": 300}  # ~5 s


@pytest.fixture(scope="module")
def uo(new_user):
    """User O, whose echo is on again whatever a test did."""
    with make_client(headers(new_user("O")["access_token"])) as c:
        try:
            yield c
        finally:
            c.delete(OFF)


def echo_off(c) -> bool:
    (m,) = [m for m in ok(c.get(f"{STUDIO}/models"))["models"] if m["id"] == "echo"]
    return m["off"]


def ids(c, **params) -> set[str]:
    return {w["id"] for w in ok(c.get(f"{STUDIO}/workflows", params=params))["workflows"]}


def block_doc() -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [{"id": "shots", "name": "Shots", "role": "shots"}],
        "blocks": [
            {"id": "i1", "lane": "shots", "at": 0, "length": 24, "kind": "image", "name": "Pic 1",
             "request": {"kind": "image", "model": "echo", "prompt": "a fox"}, "takes": [], "effects": []}
        ],
        "links": [], "transitions": [], "assets": [], "notes": [],
    }  # fmt: skip


def test_off_hides_refuses_and_turns_on(uo, api_b, anon):
    sid = new_session(uo)["id"]
    take = wait_run(uo, start_run(uo, sid, QUICK)["id"])["outputs"][0]["take_id"]
    assert not echo_off(uo) and "echo" in ids(uo)
    assert any(
        o["workflow_id"] == "echo-image-to-video"
        for o in ok(uo.get(f"{STUDIO}/takes/{take}/uses"))["uses"]
    )

    # a Mixer's song, an ended batch and a Magic board, made while it is on
    mix, _, _ = stem_mix(uo, anon)
    old = submit(uo, lines(["a red fox"]))
    wait_batch(uo, old["id"])
    board = ok(uo.post(BOARDS, json={"name": "Off", "doc": block_doc()}), 201)
    queued = start_run(uo, new_session(uo)["id"], LONGER)  # still running when it is turned off

    try:
        assert uo.put(OFF).status_code == 204 and uo.put(OFF).status_code == 204  # idempotent
        assert echo_off(uo) and not echo_off(api_b)
        assert "echo" in ids(api_b)  # another user still sees it

        # left out, and kept with off=include (flagged) or by id
        assert "echo" not in ids(uo) and "echo-video" not in ids(uo)
        listed = {
            w["id"]: w
            for w in ok(uo.get(f"{STUDIO}/workflows", params={"off": "include"}))["workflows"]
        }
        assert listed["echo"]["off"] is True
        assert ok(uo.get(f"{STUDIO}/workflows/echo"))["off"] is True
        assert not [
            o
            for o in ok(uo.get(f"{STUDIO}/takes/{take}/uses"))["uses"]
            if o["workflow_id"].startswith("echo")
        ]
        assert [m for k in ok(uo.get(f"{STUDIO}/magic/kinds"))["kinds"] for m in k["models"]
                if m["workflow_id"].startswith("echo")] == []  # fmt: skip
        assert uo.get(f"{STUDIO}/model-guides/echo").status_code == 409
        assert api_b.get(f"{STUDIO}/model-guides/echo").status_code == 200

        # refused
        assert (
            detail(
                uo.post(
                    f"{STUDIO}/sessions/{sid}/runs", json={"workflow_id": "echo", "inputs": QUICK}
                ),
                409,
            )
            == IS_OFF
        )
        body = {"workflow_id": "echo", "rows": lines(["a red fox"]), "inputs": {}}
        assert detail(uo.post(BATCHES, json=body), 409) == IS_OFF
        assert (
            detail(uo.post(f"{BATCHES}/{old['id']}/again", json={"decisions": "same"}), 409)
            == IS_OFF
        )
        run = uo.post(f"{BOARDS}/{board['id']}/run", json={"revision": 1, "blocks": ["i1"]})
        assert detail(run, 409).endswith(IS_OFF)
        regen = f"{STUDIO}/mixer/mixes/{mix['id']}/regenerate"
        again = uo.post(
            regen, json={"base_revision": 1, "clips": ["c2"], "mode": "repaint", "from": 2, "to": 6}
        )
        assert detail(again, 409) == IS_OFF

        # a queued run still finishes (cancel would also end it; it must not fail on the switch)
        assert wait_run(uo, queued["id"])["status"] == "succeeded"
    finally:
        assert uo.delete(OFF).status_code == 204

    assert not echo_off(uo) and "echo" in ids(uo)
    assert uo.delete(OFF).status_code == 204  # idempotent
    ok(uo.post(f"{STUDIO}/sessions/{sid}/runs", json={"workflow_id": "echo", "inputs": QUICK}), 202)
    assert uo.put(f"{STUDIO}/models/no-such-model/off").status_code == 404
    assert api_b.get(f"{STUDIO}/models").status_code == 200
