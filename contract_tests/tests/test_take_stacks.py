"""Stacks (API 1.126; contracts/README.md, Stacks): a version of a take of its kind (here a Repaint, an offered
action given its take directly) joins that take's stack (`stack_id`); a run given a take as a reference (the fake echo
workflow's `echo.refs`, offered for no action) stays alone; `stack=true` lists one cover per stack with
`stack.count`, filters apply to members first, pages follow their own cursor; `stack_id` lists the members;
`cover: true` makes the cover; another user's stack is empty. Name stacks (API 1.139; contracts/README.md, Name
stacks): `group=name` lists one cover per name group with `stack.name`; `name_key` lists a group's members exactly."""

import uuid

import pytest
from helpers import (
    QUICK,
    STUDIO,
    all_takes,
    new_session,
    ok,
    png_bytes,
    ref,
    start_run,
    take_of_run,
    upload,
    wait_run,
)

TOKEN = uuid.uuid4().hex[:12]  # a word only this module's prompts contain
MUSIC, REPAINT = "echo-music", "echo-repaint"


@pytest.fixture(scope="module", autouse=True)
def echo_repaint(api) -> None:
    ids = {w["id"] for w in ok(api.get(f"{STUDIO}/workflows"))["workflows"]}
    if not {MUSIC, REPAINT} <= ids:
        pytest.skip("the fake runner has no echo-music or echo-repaint workflow")


def song(client, sid: str, prompt: str, source: str | None = None) -> dict:
    """A song (echo-music), or a Repaint of `source`."""
    if source:
        wf, inputs = (
            REPAINT,
            {"repaint.source": {"take_id": source}, "repaint.span": {"start": 0.5, "end": 1}},
        )
    else:
        wf, inputs = (
            MUSIC,
            {"music.lyrics": "[verse]\nla la", "music.seconds": 4, "music.delay_ms": 0},
        )
    run = start_run(client, sid, inputs | {"prompt.text": f"{TOKEN} {prompt}"}, wf)
    assert wait_run(client, run["id"])["status"] == "succeeded"
    return take_of_run(client, run["id"])


def echo(client, sid: str, *refs: str) -> dict:
    """An echo picture, given `refs` as references."""
    run = start_run(client, sid, QUICK | {"echo.refs": [ref(r) for r in refs]})
    assert wait_run(client, run["id"])["status"] == "succeeded"
    return take_of_run(client, run["id"])


@pytest.fixture(scope="module")
def made(api) -> dict:
    """A song, its repaint and the repaint's repaint (one stack), and a lone song, oldest first."""
    sid = new_session(api, "Contract stacks")["id"]
    first = song(api, sid, "toy shop")
    edit = song(api, sid, "toy shop edit", first["id"])
    again = song(api, sid, "toy shop again", edit["id"])
    lone = song(api, sid, "fox crossing")
    return {"sid": sid, "first": first, "edit": edit, "again": again, "lone": lone}


def test_a_reference_stacks_nothing(api):
    schema = ok(api.get(f"{STUDIO}/workflows/echo"))["node_schemas"]["echo/echo"]
    refs = {p["name"]: p for p in schema["params"]}.get("refs")
    if not refs or refs.get("item") != {"image": "Image"}:
        pytest.skip("the echo workflow has no image rows param")
    sid = new_session(api, "Contract stacks: references")["id"]
    picture = echo(api, sid)
    take = echo(api, sid, picture["id"])
    assert take["parents"] == [picture["id"]] and take["stack_id"] == take["id"]


def test_stack_ids(made):
    first, edit, again, lone = (made[k] for k in ("first", "edit", "again", "lone"))
    assert first["stack_id"] == edit["stack_id"] == again["stack_id"] == first["id"]
    assert lone["stack_id"] == lone["id"]
    assert "stack" not in first  # only on the items of stack=true


def test_stacked_list(api, made):
    page = ok(api.get(f"{STUDIO}/takes", params={"session_id": made["sid"], "stack": "true"}))
    assert [(t["id"], t["stack"]) for t in page["takes"]] == [
        (made["lone"]["id"], {"count": 1}),
        (made["again"]["id"], {"count": 3}),  # the newest member is the cover
    ]
    # filters apply to members first: only "edit" matches in the stack
    page = ok(api.get(f"{STUDIO}/takes", params={"q": f"{TOKEN} edit", "stack": "true"}))
    assert [(t["id"], t["stack"]["count"]) for t in page["takes"]] == [(made["edit"]["id"], 1)]
    # a page of one stack each, without gaps or repeats
    paged = all_takes(api, session_id=made["sid"], stack="true", limit=1)
    assert [t["id"] for t in paged] == [made["lone"]["id"], made["again"]["id"]]


def test_members_and_cover(api, made):
    first, edit, again = (made[k] for k in ("first", "edit", "again"))
    members = all_takes(api, stack_id=first["id"], order="oldest")
    assert [t["id"] for t in members] == [first["id"], edit["id"], again["id"]]
    assert ok(api.patch(f"{STUDIO}/takes/{first['id']}", json={"cover": True}))["id"] == first["id"]
    page = ok(api.get(f"{STUDIO}/takes", params={"stack_id": first["id"], "stack": "true"}))
    assert [(t["id"], t["stack"]["count"]) for t in page["takes"]] == [(first["id"], 3)]
    for body in ({"cover": False}, {"cover": "yes"}):
        r = api.patch(f"{STUDIO}/takes/{first['id']}", json=body)
        assert r.status_code == 422, f"{body}: {r.status_code} {r.text}"


def test_bad_params_and_isolation(api, api_b, made):
    for params in (
        {"stack": "maybe"},
        {"stack_id": "not-a-uuid"},
        {"group": "maybe"},  # API 1.139
        {"group": "name", "stack": "true"},  # the two groupings are never sent together
        {"name_key": "x" * 201},
    ):
        r = api.get(f"{STUDIO}/takes", params=params)
        assert r.status_code == 422, f"{params}: {r.status_code} {r.text}"
    # a cursor of the plain list is not one of stacks
    plain = ok(api.get(f"{STUDIO}/takes", params={"session_id": made["sid"], "limit": 1}))
    r = api.get(f"{STUDIO}/takes", params={"stack": "true", "cursor": plain["next_cursor"]})
    assert r.status_code == 422
    assert all_takes(api_b, stack_id=made["first"]["id"]) == []
    assert all_takes(api_b, stack_id=made["first"]["id"], stack="true") == []


@pytest.fixture(scope="module")
def names(api, anon) -> dict:
    """Uploads whose titles stack by name (API 1.139): shot_01 ×3 (`_v2`, `_final`) and shot_10 alone."""
    return {
        "one": upload(api, anon, png_bytes(8, 8), filename=f"{TOKEN} shot_01.png"),
        "v2": upload(api, anon, png_bytes(9, 9), filename=f"{TOKEN} shot_01_v2.png"),
        "fin": upload(api, anon, png_bytes(10, 10), filename=f"{TOKEN} shot_01_final.png"),
        "ten": upload(api, anon, png_bytes(11, 11), filename=f"{TOKEN} shot_10.png"),
    }


def test_name_stacks(api, names):
    page = ok(api.get(f"{STUDIO}/takes", params={"q": TOKEN, "kind": "image", "group": "name"}))
    # one cover per name group, newest member first: shot_10 alone, then the shot_01 stack
    assert [(t["id"], t["stack"]) for t in page["takes"]] == [
        (names["ten"]["id"], {"count": 1, "name": f"{TOKEN} shot_10"}),
        (names["fin"]["id"], {"count": 3, "name": f"{TOKEN} shot_01"}),
    ]
    # name_key lists one name stack's members exactly: no near match (shot_10), newest first
    members = ok(
        api.get(f"{STUDIO}/takes", params={"name_key": f"{TOKEN} shot_01", "kind": "image"})
    )
    assert [t["id"] for t in members["takes"]] == [
        names["fin"]["id"],
        names["v2"]["id"],
        names["one"]["id"],
    ]
