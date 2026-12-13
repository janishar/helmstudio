"""Storage (API 1.167, plan 78; contracts/README.md "Storage"): GET /storage's takes under row-level security (a user's
own; an admin's every user's), the admin's database and hosts (the fake host's supervising runner, RUNNER_PLUGINS on,
publishes `storage` on its hosts key), and the admin's measure and clear-caches asks (202, then the report updates)."""

import httpx
import pytest
from conftest import headers, make_client
from helpers import STUDIO, detail, ok, png_bytes, upload, wait_for
from test_models import HOST

STORAGE = f"{STUDIO}/storage"
MEASURE, CLEAR = f"{STUDIO}/admin/storage/measure", f"{STUDIO}/admin/storage/clear-caches"


@pytest.fixture(scope="module")
def fresh(new_user):
    """Two new users with no takes: C and D."""
    with (
        make_client(headers(new_user("StorageC")["access_token"])) as c,
        make_client(headers(new_user("StorageD")["access_token"])) as d,
    ):
        yield c, d


def kinds(storage: dict) -> dict[str, tuple[int, int]]:
    return {k["kind"]: (k["count"], k["bytes"]) for k in storage["takes"]["kinds"]}


def fake_report(admin: httpx.Client) -> dict | None:
    return next((h for h in ok(admin.get(STORAGE)).get("hosts", []) if h["host"] == HOST), None)


def test_a_user_sees_only_their_own_takes(fresh, anon):
    c, d = fresh
    empty = ok(c.get(STORAGE))
    assert [k["kind"] for k in empty["takes"]["kinds"]] == ["video", "audio", "image", "thumbnails"]
    assert (
        empty["takes"]["count"] == 0
        and empty["takes"]["bytes"] == 0
        and "deleted" not in empty["takes"]
    )
    assert "hosts" not in empty and "database_bytes" not in empty
    data = png_bytes(64, 48)
    take = upload(c, anon, data)
    mine = ok(c.get(STORAGE))
    assert kinds(mine)["image"] == (1, len(data)) and mine["takes"]["count"] == 1
    assert mine["takes"]["bytes"] >= len(data)
    other = ok(d.get(STORAGE))  # another user's are never summed
    assert other["takes"]["count"] == 0 and other["takes"]["bytes"] == 0
    ok(c.delete(f"{STUDIO}/takes/{take['id']}"), 204)
    gone = ok(c.get(STORAGE))
    assert kinds(gone)["image"] == (0, 0)
    assert gone["takes"].get("deleted", {"count": 1})["count"] == 1  # until the sweep removes it


def test_an_admin_sees_every_user_the_database_and_the_hosts(admin, fresh, anon):
    c, _ = fresh
    upload(c, anon, png_bytes(32, 32))
    all_ = ok(admin.get(STORAGE))
    assert all_["takes"]["bytes"] >= ok(c.get(STORAGE))["takes"]["bytes"]
    assert all_["database_bytes"] > 0
    report = wait_for(lambda: fake_report(admin), timeout=60, what=f"{HOST}'s storage report")
    assert report["online"] and isinstance(report["disks"], list)
    for h in ok(admin.get(f"{STUDIO}/hosts"))["hosts"]:  # the report rides only on GET /storage
        assert "storage" not in h and "storage" not in (h.get("admin") or {})


def test_measure_updates_the_report(admin):
    before = wait_for(
        lambda: (r := fake_report(admin)) and not r["measuring"] and r.get("measured_at") and r,
        timeout=120,
        what=f"{HOST}'s first measure",
    )
    assert ok(admin.post(MEASURE, json={"host": HOST}), 202) == {"hosts": [HOST]}
    after = wait_for(
        lambda: (
            (r := fake_report(admin))
            and not r["measuring"]
            and r.get("measured_at", "") > before["measured_at"]
            and r
        ),
        timeout=120,
        what=f"{HOST} measured again",
    )
    assert "bytes" in after and "caches" in after and "models" in after
    assert HOST in ok(admin.post(MEASURE), 202)["hosts"]  # no body: every host with a report


def test_clear_caches(admin):
    assert ok(admin.post(CLEAR, json={"host": HOST}), 202) == {"hosts": [HOST]}


def test_the_asks_are_an_admins(admin, api):
    assert detail(api.post(MEASURE, json={"host": HOST}), 403)
    assert detail(api.post(CLEAR, json={"host": HOST}), 403)
    assert detail(admin.post(MEASURE, json={"host": "nohost"}), 404)
    assert detail(admin.post(CLEAR, json={"host": "nohost"}), 404)
    assert detail(admin.post(CLEAR, json={}), 422)
    assert detail(admin.post(CLEAR, json={"host": ""}), 422)
    assert detail(admin.post(MEASURE, json={"host": HOST, "all": True}), 422)
