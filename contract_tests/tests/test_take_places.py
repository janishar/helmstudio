"""Places (API 1.126; contracts/README.md, Places): a Create take's `place` is its project, an upload has none;
GET /v1/studio/takes `place` lists one place's takes and `source=magic` is a filter only; GET /v1/studio/takes/places
lists the places with their counts, newest first, by `kind` and `q`; another user's place matches nothing. Magic
names and board places are covered by studio's own tests (a board run needs its runners)."""

import uuid

import pytest
from helpers import (
    QUICK,
    STUDIO,
    all_takes,
    new_session,
    ok,
    png_bytes,
    start_run,
    take_of_run,
    upload,
    wait_run,
)

TOKEN = uuid.uuid4().hex[:12]  # a word only this module's project title has


@pytest.fixture(scope="module")
def made(api, anon) -> dict:
    """A project named with TOKEN and two takes made there, and an upload."""
    session = new_session(api, f"Contract places {TOKEN}")
    takes = []
    for prompt in ("toy shop", "toy shop again"):
        run = start_run(api, session["id"], QUICK | {"prompt.text": prompt})
        assert wait_run(api, run["id"])["status"] == "succeeded"
        takes.append(take_of_run(api, run["id"]))
    return {"session": session, "takes": takes, "upload": upload(api, anon, png_bytes(8, 8))}


def test_take_place(api, made):
    session = made["session"]
    want = {"kind": "create", "id": session["id"], "title": session["title"]}
    assert made["takes"][0]["place"] == want
    assert ok(api.get(f"{STUDIO}/takes/{made['takes'][1]['id']}"))["place"] == want
    assert "place" not in made["upload"]


def test_place_filter_and_source_magic(api, made):
    listed = all_takes(api, place=made["session"]["id"])
    assert sorted(t["id"] for t in listed) == sorted(t["id"] for t in made["takes"])
    assert all_takes(api, place=str(uuid.uuid4())) == []
    page = ok(
        api.get(f"{STUDIO}/takes", params={"source": "magic", "place": made["session"]["id"]})
    )
    assert page["takes"] == []  # a Create project's takes are not Magic's
    for params in ({"place": "nope"}, {"source": "board"}):
        r = api.get(f"{STUDIO}/takes", params=params)
        assert r.status_code == 422, f"{params}: {r.status_code} {r.text}"


def test_places(api, made):
    places = ok(api.get(f"{STUDIO}/takes/places", params={"q": TOKEN}))["places"]
    assert places == [
        {
            "kind": "create",
            "id": made["session"]["id"],
            "title": made["session"]["title"],
            "count": 2,
        }
    ]
    assert (
        ok(api.get(f"{STUDIO}/takes/places", params={"q": TOKEN, "kind": "magic"}))["places"] == []
    )
    every = ok(api.get(f"{STUDIO}/takes/places"))["places"]
    assert len(every) <= 50 and made["session"]["id"] in [p["id"] for p in every]
    for params in ({"kind": "upload"}, {"q": "x" * 201}):
        r = api.get(f"{STUDIO}/takes/places", params=params)
        assert r.status_code == 422, f"{params}: {r.status_code} {r.text}"


def test_isolation(api_b, made):
    assert ok(api_b.get(f"{STUDIO}/takes/places", params={"q": TOKEN}))["places"] == []
    assert ok(api_b.get(f"{STUDIO}/takes", params={"place": made["session"]["id"]}))["takes"] == []


def test_group_session(api, api_b, made):
    """API 1.172 (contracts/README.md, Session groups): group=session lists takes by session with the page's groups,
    pages with a cursor of its own, and never shows another user's."""
    sid, session = made["session"]["id"], made["session"]
    params = {"group": "session", "place": sid}
    page = ok(api.get(f"{STUDIO}/takes", params=params))
    assert [t["id"] for t in page["takes"]] == [t["id"] for t in reversed(made["takes"])]
    place = {"kind": "create", "id": sid, "title": session["title"]}
    assert page["groups"] == [
        {"session_id": sid, "title": session["title"], "place": place, "count": 2}
    ]
    first = ok(api.get(f"{STUDIO}/takes", params=params | {"limit": 1}))
    second = ok(
        api.get(f"{STUDIO}/takes", params=params | {"limit": 1, "cursor": first["next_cursor"]})
    )
    assert [t["id"] for t in first["takes"] + second["takes"]] == [t["id"] for t in page["takes"]]
    assert second["groups"][0]["count"] == 2
    uploads = ok(api.get(f"{STUDIO}/takes", params={"group": "session", "source": "upload"}))
    assert [g["session_id"] for g in uploads["groups"]] == [None]
    assert uploads["groups"][0]["place"] is None and uploads["groups"][0]["count"] >= 1
    for bad in (
        {"group": "session", "stack": "true"},
        # a plain list's cursor (this module made three takes)
        {
            "group": "session",
            "cursor": ok(api.get(f"{STUDIO}/takes", params={"limit": 1}))["next_cursor"],
        },
    ):
        r = api.get(f"{STUDIO}/takes", params=bad)
        assert r.status_code == 422, f"{bad}: {r.status_code} {r.text}"
    other = ok(api_b.get(f"{STUDIO}/takes", params=params))
    assert other["takes"] == [] and other["groups"] == []
