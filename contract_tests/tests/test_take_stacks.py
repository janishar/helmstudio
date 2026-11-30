"""Stacks (API 1.126; contracts/README.md, Stacks): a take made from a take of its kind joins that take's stack
(`stack_id`); `stack=true` lists one cover per stack with `stack.count`, filters apply to members first, pages follow
their own cursor; `stack_id` lists the members; `cover: true` makes the cover; another user's stack is empty.
Lineage comes from the fake echo workflow's `echo.refs`: skipped when it has none."""

import uuid

import pytest
from helpers import QUICK, STUDIO, all_takes, new_session, ok, ref, start_run, take_of_run, wait_run

TOKEN = uuid.uuid4().hex[:12]  # a word only this module's prompts contain


@pytest.fixture(scope="module", autouse=True)
def echo_refs(api) -> None:
    schema = ok(api.get(f"{STUDIO}/workflows/echo"))["node_schemas"]["echo/echo"]
    refs = {p["name"]: p for p in schema["params"]}.get("refs")
    if not refs or refs.get("item") != {"image": "Image"}:
        pytest.skip("the echo workflow has no image rows param")


def run_take(client, sid: str, prompt: str, *parents: str) -> dict:
    run = start_run(
        client,
        sid,
        QUICK | {"prompt.text": f"{TOKEN} {prompt}", "echo.refs": [ref(p) for p in parents]},
    )
    assert wait_run(client, run["id"])["status"] == "succeeded"
    return take_of_run(client, run["id"])


@pytest.fixture(scope="module")
def made(api) -> dict:
    """A reference, its edit and the edit's edit (one stack), and a lone take, oldest first."""
    sid = new_session(api, "Contract stacks")["id"]
    first = run_take(api, sid, "toy shop")
    edit = run_take(api, sid, "toy shop edit", first["id"])
    again = run_take(api, sid, "toy shop again", edit["id"])
    lone = run_take(api, sid, "fox crossing")
    return {"sid": sid, "first": first, "edit": edit, "again": again, "lone": lone}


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
    for params in ({"stack": "maybe"}, {"stack_id": "not-a-uuid"}):
        r = api.get(f"{STUDIO}/takes", params=params)
        assert r.status_code == 422, f"{params}: {r.status_code} {r.text}"
    # a cursor of the plain list is not one of stacks
    plain = ok(api.get(f"{STUDIO}/takes", params={"session_id": made["sid"], "limit": 1}))
    r = api.get(f"{STUDIO}/takes", params={"stack": "true", "cursor": plain["next_cursor"]})
    assert r.status_code == 422
    assert all_takes(api_b, stack_id=made["first"]["id"]) == []
    assert all_takes(api_b, stack_id=made["first"]["id"], stack="true") == []
