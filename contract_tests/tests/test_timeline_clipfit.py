"""Timeline: canvas, clip fit and speed (API 1.113, alpha.8 rows 12 and 13, plan 43; contracts/README.md "Timeline:
canvas, clip fit and speed"): through Kong in fake mode, echo-video takes (256 × 128, 49 frames at 24 fps) and an
echo-voice-over line. The Timeline's canvas op (size snapped to 8, a new fps keeping every cut in seconds, the
dissolve in even frames, the History row, the diff's target, canvas_short, 12.5 fps refused); a clip set to fill (slow
and fast) and given its own fit and fit_width, each answer what check.py's t_apply says, the agent view's speed,
rate, fit and made_at, the frame's source time, the export plan's `speed` reason and (with a media host) an export at
the new size; an audio clip slowed to fill; a Magic board whose old Slow effect still bakes on Send while a fill
block's Slow is skipped, a fit on a voice block refused, the fill block's rate in the agent view, and the sequence
Send makes carrying the board's fit, fps and the block's speed. Every JSON answer is checked against openapi.yaml with
CONTRACT_SCHEMAS=1. No GPU."""

import pytest
from conftest import headers, make_client
from helpers import STUDIO, check, new_session, ok, start_run, take_of_run, wait_for, wait_run
from test_magic import BOARDS
from test_magic_runs import shot
from test_timeline import TL, VIDEO, clips, doc, facts, plan, reasons, video_inputs, wait_job
from test_timeline_audio import SPEAK, speak_inputs


@pytest.fixture(scope="module")
def uf(new_user):
    """User F: this module's sequences and boards."""
    with make_client(headers(new_user("Fit")["access_token"])) as c:
        yield c


@pytest.fixture(scope="module")
def live(uf) -> dict:
    """Two echo-video takes (256 × 128, 49 frames at 24 fps) and, when the fake has it, an echo-voice-over line."""
    ids = {w["id"] for w in ok(uf.get(f"{STUDIO}/workflows"))["workflows"]}
    if VIDEO not in ids:
        pytest.skip("the fake runner has no echo-video")
    sid = new_session(uf, "Clip fit")["id"]
    runs = {k: start_run(uf, sid, video_inputs(text=k), VIDEO) for k in ("a", "b")}
    if SPEAK in ids:
        runs["line"] = start_run(uf, sid, speak_inputs(), SPEAK)
    out = {}
    for k, r in runs.items():
        assert wait_run(uf, r["id"])["status"] == "succeeded"
        out[k] = take_of_run(uf, r["id"])
    return out


def takes_of(live: dict) -> dict:
    """take id → facts for check.py, with made_with (a workflow made them: made_at)."""
    return {
        t["id"]: facts(t) | {"made_with": {"workflow_id": t["made_with"]["workflow_id"]}}
        for t in live.values()
    }


def edits(c, tl: dict, *ops: dict, status: int = 200, dry: bool = False) -> dict:
    body = {"base_revision": tl["revision"], "ops": list(ops)} | ({"dry_run": True} if dry else {})
    return ok(c.post(f"{TL}/{tl['id']}/edits", json=body), status)


def applied(c, tl: dict, op: dict, takes: dict) -> dict:
    """One op through /edits; its document and warnings must be what check.py's t_apply says."""
    want = check.t_apply(doc(tl), op, takes)
    assert "document" in want, f"{op}: {want}"
    r = edits(c, tl, op)
    assert doc(r["timeline"]) == want["document"], op
    for w in want.get("warnings", []):
        assert w in r["warnings"], (w, r["warnings"])
    return r


def two_shot(c, live: dict) -> dict:
    """A sequence of both takes, trimmed so a 12-frame dissolve has its handles."""
    a, b = live["a"]["id"], live["b"]["id"]
    tl = ok(c.post(TL, json={"name": "Canvas", "take_ids": [a, b]}), 201)
    first, second = (x["id"] for x in clips(tl))
    r = edits(
        c,
        tl,
        {"op": "trim", "clip": first, "edge": "out", "delta": -0.5},
        {"op": "trim", "clip": second, "edge": "in", "delta": 0.5},
        {"op": "set", "clip": second, "transition_in": {"type": "dissolve", "frames": 12}},
    )
    return r["timeline"]


def test_the_timeline_canvas_op(uf, live):
    takes = takes_of(live)
    tl = two_shot(uf, live)
    assert tl["target"] == {
        "width": 256,
        "height": 128,
        "fps": 24,
        "sample_rate": 48000,
    }  # no fit: contain
    # a dry run first: nothing stored
    op = {"op": "canvas", "width": 141, "height": 255, "fps": 30, "fit": "crop"}
    dry = edits(uf, tl, op, dry=True)
    assert dry["diff"]["target"] == [tl["target"], dry["timeline"]["target"]]
    assert ok(uf.get(f"{TL}/{tl['id']}"))["revision"] == tl["revision"]
    r = applied(uf, tl, op, takes)
    now = r["timeline"]
    assert now["target"] == {
        "width": 144,
        "height": 256,
        "fps": 30,
        "sample_rate": 48000,
        "fit": "crop",
    }
    assert abs(now["duration_s"] - tl["duration_s"]) <= 1 / 30  # every cut kept in seconds
    assert clips(now)[1]["transition_in"]["frames"] % 2 == 0
    revs = ok(uf.get(f"{TL}/{tl['id']}/revisions", params={"limit": 1}))["revisions"]
    assert revs[0]["ops_summary"] == "Sequence 256 × 128 · 24 fps → 144 × 256 · 30 fps, crop"
    # the fit alone; null is the default (contain, absent)
    r = applied(uf, now, {"op": "canvas", "fit": None}, takes)
    assert "fit" not in r["timeline"]["target"] and r["diff"]["changed"] == []
    revs = ok(uf.get(f"{TL}/{tl['id']}/revisions", params={"limit": 1}))["revisions"]
    assert revs[0]["ops_summary"] == "Sequence fit: fit"
    # any whole fps; a clip of one frame at 24 rounds to none at 10: canvas_short; 12.5 is not a rate
    cur = r["timeline"]
    cut = edits(uf, cur, {"op": "canvas", "fps": 24})["timeline"]
    e = edits(
        uf,
        cut,
        {"op": "split", "track": "V1", "at": 1 / 24},
        {"op": "canvas", "fps": 10},
        status=422,
    )
    assert (
        e["code"] == "canvas_short" and e["op_index"] == 1 and e["detail"] == "ops[1]: canvas_short"
    )
    assert edits(uf, cut, {"op": "canvas", "fps": 12.5}, status=422)["detail"].startswith(
        "ops[0]: fps must be"
    )
    assert edits(uf, cut, {"op": "canvas", "fps": 12})["timeline"]["target"]["fps"] == 12


def test_a_clip_with_fill_fit_and_fit_width(uf, live):
    takes = takes_of(live)
    a, b = live["a"]["id"], live["b"]["id"]
    tl = ok(uf.post(TL, json={"name": "Fill", "take_ids": [a, b]}), 201)
    first, second = (x["id"] for x in clips(tl))
    tl = applied(uf, tl, {"op": "canvas", "width": 128, "height": 256, "fit": "crop"}, takes)[
        "timeline"
    ]
    # 49 frames of take over 3 s (0.68×, slow); V1 ripples
    tl = applied(uf, tl, {"op": "set", "clip": first, "speed": "fill", "hold": 3}, takes)[
        "timeline"
    ]
    tl = applied(uf, tl, {"op": "set", "clip": second, "fit": "fit_width"}, takes)["timeline"]
    c = clips(tl)[0]
    assert c["speed"] == "fill" and c["hold"] == 3 and (c["in"], c["out"]) == (0, 49 / 24)
    assert clips(tl)[1]["fit"] == "fit_width" and tl["frames"] == 72 + 49
    view = ok(uf.get(f"{TL}/{tl['id']}", params={"view": "agent"}))
    v = {x["id"]: x for x in view["clips"]}
    assert v[first]["speed"] == "fill" and abs(v[first]["rate"] - (49 / 24) / 3) < 1e-9
    assert v[second]["fit"] == "fit_width" and "speed" not in v[second]
    assert v[first]["made_at"] == {
        "width": 256,
        "height": 128,
        "fps": 24,
    }  # made by a workflow at another size
    frame = ok(uf.post(f"{TL}/{tl['id']}/frame", json={"at": 1.5}))
    assert abs(frame["t"] - 1.5 * (49 / 24) / 3) < 1 / 24
    # fast: its 49 frames over 0.75 s (2.7×), then past 4× is refused
    tl = applied(uf, tl, {"op": "set", "clip": first, "hold": 0.75}, takes)["timeline"]
    r = edits(uf, tl, {"op": "set", "clip": first, "hold": 0.25}, status=422)
    assert r["code"] == "speed_range"
    # a fill clip is never stream copied; the clip's own fit comes off with null
    p = plan(uf, tl)
    assert ("speed", first) in reasons(p) and not p["stream_copy"]
    tl = applied(uf, tl, {"op": "set", "clip": second, "fit": None}, takes)["timeline"]
    assert "fit" not in clips(tl)[1]
    if p["host"] is None:
        pytest.skip(
            "no live env advertises media (ffmpeg): the Docker fake runner's image has none"
        )
    job = ok(uf.post(f"{TL}/{tl['id']}/export", json={"revision": tl["revision"]}), 202)
    done = wait_job(uf, job["id"])
    assert done["status"] == "succeeded", done
    out = ok(uf.get(f"{STUDIO}/takes/{done['take_id']}"))
    assert (out["width"], out["height"]) == (128, 256) and out["video"]["frames"] == tl["frames"]


def test_slow_and_fast_audio_fill(uf, live):
    if "line" not in live:
        pytest.skip("the fake runner has no echo-voice-over")
    takes = takes_of(live)
    line = live["line"]
    tl = ok(
        uf.post(TL, json={"name": "Voice fill", "take_ids": [live["a"]["id"], live["b"]["id"]]}),
        201,
    )
    tl = edits(uf, tl, {"op": "add_track"}, {"op": "add", "take_ids": [line["id"]], "track": "A2"})[
        "timeline"
    ]
    m = clips(tl, 1)[0]
    span = m["out"] - m["in"]
    hold = min(round(span * 1.5 * 24), tl["frames"]) / 24  # slower, kept inside V1
    assert 0.25 <= span / hold <= 4, (span, hold)
    tl = applied(uf, tl, {"op": "set", "clip": m["id"], "speed": "fill", "hold": hold}, takes)[
        "timeline"
    ]
    a = clips(tl, 1)[0]
    assert a["speed"] == "fill" and a["hold"] == hold and a["out"] - a["in"] == span
    view = ok(uf.get(f"{TL}/{tl['id']}", params={"view": "agent"}))
    v = next(x for x in view["clips"] if x["id"] == m["id"])
    assert abs(v["rate"] - span / hold) < 1e-6 and "made_at" not in v
    # faster: what it plays over a shorter hold (trim moves its length, not what it plays)
    tl = applied(
        uf,
        tl,
        {"op": "trim", "clip": m["id"], "edge": "out", "delta": -round(hold / 2 * 24) / 24},
        takes,
    )["timeline"]
    assert clips(tl, 1)[0]["out"] - clips(tl, 1)[0]["in"] == span
    tl = applied(uf, tl, {"op": "set", "clip": m["id"], "speed": None}, takes)["timeline"]
    assert "speed" not in clips(tl, 1)[0] and "hold" not in clips(tl, 1)[0]


def fill_doc() -> dict:
    return {
        "target": {"width": 256, "height": 144, "fps": 24, "sample_rate": 48000},
        "lanes": [
            {"id": "shots", "name": "Shots", "role": "shots"},
            {"id": "lines", "name": "Lines", "role": "voice"},
        ],
        "blocks": [
            shot("s1", 0, "a pier at dusk"),
            shot("s2", 24, "rain on the water"),
            {
                "id": "v1",
                "lane": "lines",
                "at": 0,
                "length": 24,
                "kind": "voice",
                "name": "Line 1",
                "request": {"kind": "voice", "line": "Not again."},
                "takes": [],
                "effects": [],
            },
        ],
        "links": [],
        "transitions": [],
        "assets": [],
        "notes": [],
    }


def test_old_slow_still_bakes_and_fill_wins(uf):
    b = ok(uf.post(BOARDS, json={"name": "Slow", "doc": fill_doc()}), 201)
    base = f"{BOARDS}/{b['id']}"
    ok(uf.post(f"{base}/run", json={"revision": 1, "lane": "shots"}), 202)
    board = wait_for(
        lambda: (
            (x := ok(uf.get(base)))
            and all(x["status"][k]["status"] == "done" for k in ("s1", "s2"))
            and x
        ),
        what="both shots' takes",
    )
    slow = {"name": "Slow", "params": {"rate": 0.5}}
    r = ok(
        uf.post(
            f"{base}/edits",
            json={
                "base_revision": board["revision"],
                "ops": [
                    {"op": "effect", "ids": ["s1", "s2"], "effect": slow},
                    {"op": "trim", "id": "s2", "length": 12},
                    {"op": "block", "id": "s2", "set": {"speed": "fill", "fit": "contain"}},
                    {"op": "canvas", "fit": "contain"},
                ],
            },
        )
    )
    rev = r["revision"]
    s2 = next(x for x in r["board"]["doc"]["blocks"] if x["id"] == "s2")
    assert (s2["speed"], s2["fit"]) == ("fill", "contain") and r["board"]["doc"]["target"][
        "fit"
    ] == "contain"
    # a fit on a voice block is the board rules' 422
    bad = uf.post(
        f"{base}/edits",
        json={"base_revision": rev, "ops": [{"op": "block", "id": "v1", "set": {"fit": "crop"}}]},
    )
    assert bad.status_code == 422 and bad.json()["detail"].endswith(
        ": fit is for picture blocks"
    ), bad.text
    view = ok(uf.get(base, params={"view": "agent"}))
    vb = next(x for x in view["blocks"] if x["id"] == "s2")
    take = ok(uf.get(f"{STUDIO}/takes/{s2['takes'][-1]}"))
    assert vb["speed"] == "fill" and vb["fit"] == "contain"
    assert abs(vb["rate"] - take["video"]["duration_s"] / 0.5) < 1e-6
    # Send: Shot 1's Slow bakes as before; Shot 2 fills its block, its Slow skipped with a warning
    p = ok(uf.post(f"{base}/send", json={"revision": rev, "dry_run": True}))["plan"]
    how = {(e["block"], e["name"]): e["how"] for e in p["effects"]}
    assert how == {("s1", "Slow"): "baked", ("s2", "Slow"): "skipped"}, p
    assert "Shot 2 plays to fill its block: its Slow isn't baked" in p["warnings"]
    assert p["bakes"] == 1
    if p["host"] is None:
        pytest.skip(
            "no live env advertises media (ffmpeg): the Docker fake runner's image has none"
        )
    sent = ok(uf.post(f"{base}/send", json={"revision": rev}), 202)["send"]
    sent = wait_for(
        lambda: (
            (s := next(x for x in ok(uf.get(f"{base}/sends"))["sends"] if x["id"] == sent["id"]))
            and s["status"] in ("done", "failed")
            and s
        ),
        what="the Slow bake",
        timeout=240,
    )
    assert sent["status"] == "done", sent
    tl = ok(uf.get(f"{TL}/{sent['timeline_id']}"))
    assert tl["target"]["fit"] == "contain" and tl["target"]["fps"] == 24
    fill = next(c for c in clips(tl) if c.get("speed") == "fill")
    assert fill["hold"] == 0.5 and fill["fit"] == "contain" and fill["take_id"] == s2["takes"][-1]
    baked = ok(uf.get(f"{STUDIO}/takes/{clips(tl)[0]['take_id']}"))
    assert baked["source"] == "bake"
