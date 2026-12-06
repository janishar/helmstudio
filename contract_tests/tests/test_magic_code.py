"""Code shots in Magic (API 1.138, alpha.11 row 19, plan 60; contracts/README.md "Magic: code shots") end to end on the
fake stack: Code is a video model; Run on a Code shot holds a code shot in the board's session (its brief from the
scene, the frame's beats, the cast and the Look), it waits at its stills on the block, Render renders it and its take
joins the block; an options change re-renders it for 0 tokens and a prompt change writes it again; Change… edits the
take onto the block; a held run stops when its block is deleted or turned off, or its board deleted; the plan counts
tokens and writers; the rules on request.code. Serial (in conftest's SERIAL): it scripts the fake writer."""

import uuid

import pytest
from helpers import STUDIO, detail, ok, wait_for
from test_code_writer import call, ended, run_of, script, waiting, writer, writer_of  # noqa: F401  (writer: a fixture)
from test_director import fake_ctl  # noqa: F401  (a fixture)

KINDS = f"{STUDIO}/magic/kinds"
BOARDS = f"{STUDIO}/magic/boards"


def blk(id_: str, lane: str, at: int, length: int, kind: str, name: str, **request) -> dict:
    return {"id": id_, "lane": lane, "at": at, "length": length, "kind": kind, "name": name,
            "request": {"kind": kind} | request, "takes": [], "effects": []}  # fmt: skip


def code_shot(id_: str, at: int, prompt: str, length: int = 48, **code) -> dict:
    return blk(id_, "shots", at, length, "video", "Title", model="echo-code", prompt=prompt,
               code={"style": "code-styles/cutline"} | code)  # fmt: skip


def board_doc(*shots: dict) -> dict:
    return {
        "target": {"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
        "lanes": [
            {"id": "script", "name": "Script", "role": "script"},
            {"id": "story", "name": "Storyboard", "role": "storyboard"},
            {"id": "shots", "name": "Shots", "role": "shots"},
        ],
        "blocks": [
            blk(
                "sc1",
                "script",
                0,
                48,
                "scene",
                "Scene 1",
                heading="EXT. PIER – DAWN",
                text="Ana walks.",
                refs=[{"asset": "a1"}],
            ),
            blk(
                "f1",
                "story",
                0,
                48,
                "frame",
                "Frame 1",
                prompt="the pier",
                panels=[
                    {"id": "p1", "length": 48, "action": "The title fades in", "camera": "Static"}
                ],
            ),
            *shots,
        ],
        "links": [],
        "transitions": [],
        "notes": [],
        "assets": [
            {
                "id": "a1",
                "kind": "character",
                "handle": "ana",
                "name": "Ana",
                "sheet": [],
                "note": "the keeper",
            }
        ],
        "look_book": {
            "words": "35 mm film",
            "palette": [{"hex": "#b7410e", "name": "rust"}],
            "pictures": [],
        },
    }


def new_board(api, *shots: dict) -> tuple[str, dict]:
    b = ok(
        api.post(BOARDS, json={"name": f"Code {uuid.uuid4().hex[:6]}", "doc": board_doc(*shots)}),
        201,
    )
    return f"{BOARDS}/{b['id']}", b


def get(api, base: str) -> dict:
    return ok(api.get(base))


def run_blocks(api, base: str, *blocks: str) -> dict:
    return ok(
        api.post(
            f"{base}/run", json={"revision": get(api, base)["revision"], "blocks": list(blocks)}
        ),
        202,
    )


def edit(api, base: str, *ops: dict) -> dict:
    return ok(
        api.post(
            f"{base}/edits", json={"base_revision": get(api, base)["revision"], "ops": list(ops)}
        )
    )


def block(board: dict, id_: str) -> dict:
    return next(b for b in board["doc"]["blocks"] if b["id"] == id_)


def landed(api, base: str, id_: str, take_count: int) -> dict:
    return wait_for(lambda: (b := get(api, base)) and len(block(b, id_)["takes"]) >= take_count and b,
                    timeout=60, what=f"{id_}'s take {take_count}")  # fmt: skip


def test_code_is_a_video_model(api):
    video = next(k for k in ok(api.get(KINDS))["kinds"] if k["kind"] == "video")
    code = [m for m in video["models"] if m.get("code")]
    assert len(code) == 1 and code[0]["name"] == "Code" and code[0]["workflow_id"] == "echo-code"
    assert code[0]["fields"] == ["prompt", "length", "size", "seed"]


def test_a_code_shot_waits_renders_and_joins_its_block(api, api_b, writer):  # noqa: F811
    token = writer_of(writer, call("finish"))
    base, _ = new_board(api, code_shot("c1", 0, f"A title card {token}", stills_first=True,
                                       texts={"title": "The Keeper"}))  # fmt: skip
    plan = ok(api.post(f"{base}/plan", json={"blocks": ["c1"]}))
    pb = plan["blocks"][0]
    assert (
        pb["source"] == "style"
        and pb["code"]["tokens"] > 0
        and plan["tokens"] == pb["code"]["tokens"]
    ), plan
    started = run_blocks(api, base, "c1")["started"]
    rid = started[0]["run_id"]
    assert run_of(api, rid)["session_id"] == get(api, base)["session_id"]
    first = waiting(api, rid)
    assert first["code"]["stills"]
    b = get(api, base)
    assert b["status"]["c1"]["status"] == "running"
    assert next(r for r in b["runs"] if r["run_id"] == rid)["code"]["step"] == "wait"
    # Run on a waiting block: running, a lane's Run skips it
    lane = ok(api.post(f"{base}/run", json={"revision": b["revision"], "lane": "shots"}), 202)
    assert lane["started"] == [] and lane["skipped"][0]["block"] == "c1"
    # another user can't Change… it
    assert api_b.post(f"{base}/blocks/c1/code-edit", json={"change": "x"}).status_code == 404
    ok(api.post(f"{STUDIO}/runs/{rid}/code", json={"action": "render"}), 202)
    assert ended(api, rid)["status"] == "succeeded"
    b = landed(api, base, "c1", 1)
    take = block(b, "c1")["takes"][0]
    assert b["status"]["c1"]["status"] == "done"
    agent = ok(api.get(f"{base}?view=agent"))
    c1 = next(x for x in agent["blocks"] if x["id"] == "c1")
    assert c1["code"]["run_id"] == rid and "Scene: EXT. PIER – DAWN" in c1["reads"]["prompt"]
    assert (
        "Palette: rust #b7410e." in c1["reads"]["prompt"]
        and "- Ana (character): the keeper" in c1["reads"]["prompt"]
    )

    # an options change: out of date, re-rendered from its code for 0 tokens
    edit(api, base, {"op": "block", "id": "c1", "set": {"request": block(b, "c1")["request"] | {
        "code": block(b, "c1")["request"]["code"] | {"options": {"palette": "Plum"}}}}})  # fmt: skip
    st = get(api, base)["status"]["c1"]
    assert st["status"] == "out_of_date" and st["rerender"] is True
    assert ok(api.post(f"{base}/plan", json={"blocks": ["c1"]}))["blocks"][0]["code"]["tokens"] == 0
    re = run_blocks(api, base, "c1")["started"][0]["run_id"]
    assert run_of(api, re)["code"]["writer"] is None
    assert ended(api, re)["status"] == "succeeded"
    b = landed(api, base, "c1", 2)
    assert b["status"]["c1"]["status"] == "done" and "rerender" not in b["status"]["c1"]

    # Change…: the writer edits the shown take; the new take joins the block, a version of the old one
    script(writer, call("finish"), who=token)
    ch = ok(api.post(f"{base}/blocks/c1/code-edit", json={"change": "end on a black card"}), 202)
    cid = ch["started"][0]["run_id"]
    assert run_of(api, cid)["code"]["writer"]["model"] == writer
    waiting(api, cid)  # the block's Stills first holds its Change… too
    ok(api.post(f"{STUDIO}/runs/{cid}/code", json={"action": "render"}), 202)
    assert ended(api, cid)["status"] == "succeeded"
    b = landed(api, base, "c1", 3)
    t3 = ok(api.get(f"{STUDIO}/takes/{block(b, 'c1')['takes'][2]}"))
    assert t3["parents"][:1] == [block(b, "c1")["takes"][1]]
    assert take in block(b, "c1")["takes"]

    # a prompt change writes it again (the writer); Stills first off: it renders straight on
    token2 = writer_of(writer, call("finish"))
    req = block(b, "c1")["request"]
    edit(api, base, {"op": "block", "id": "c1", "set": {"request": req | {
        "prompt": f"A darker title {token2}", "code": req["code"] | {"stills_first": False}}}})  # fmt: skip
    st = get(api, base)["status"]["c1"]
    assert st["status"] == "out_of_date" and "rerender" not in st
    w = run_blocks(api, base, "c1")["started"][0]["run_id"]
    assert run_of(api, w)["code"]["writer"]["model"] == writer
    assert ended(api, w)["status"] == "succeeded"


@pytest.mark.parametrize("how", ["delete", "off", "lane_off", "undo", "restore", "board"])
def test_a_held_code_shot_stops_when_its_block_or_board_goes(api, writer, how):  # noqa: F811
    token = writer_of(writer, call("finish"))
    if how in ("undo", "restore"):  # the block comes from an edit (revision 2) that is then undone
        base, _ = new_board(api)
        shot = code_shot("c1", 0, f"A map {token}", stills_first=True)
        del shot["id"]
        added = edit(api, base, {"op": "add", "block": shot, "mode": "insert"})
        c1 = next(b["id"] for b in added["board"]["doc"]["blocks"] if b["kind"] == "video")
    else:
        base, _ = new_board(api, code_shot("c1", 0, f"A map {token}", stills_first=True))
        c1 = "c1"
    rid = run_blocks(api, base, c1)["started"][0]["run_id"]
    waiting(api, rid)
    rev = get(api, base)["revision"]
    if how == "delete":
        edit(api, base, {"op": "delete", "ids": ["c1"], "mode": "overwrite"})
    elif how == "off":
        edit(api, base, {"op": "block", "id": "c1", "set": {"off": True}})
    elif how == "lane_off":
        edit(api, base, {"op": "lane", "id": "shots", "set": {"off": True}})
    elif how == "undo":
        ok(api.post(f"{base}/undo", json={"revision": rev}))
    elif how == "restore":
        ok(api.post(f"{base}/restore", json={"revision": rev, "to": 1}))
    else:
        assert api.delete(base).status_code == 204
    assert run_of(api, rid)["status"] == "cancelled"


def test_request_code_rules_and_reasons(api):
    bad = code_shot("c1", 0, "x")
    bad["request"]["count"] = 2
    r = api.post(BOARDS, json={"name": "x", "doc": board_doc(bad)})
    assert detail(r, 422) == "doc: blocks[2]: Code shots make one take"
    other = blk(
        "c1",
        "shots",
        0,
        48,
        "video",
        "Shot",
        model="echo-video",
        code={"style": "code-styles/cutline"},
    )
    assert (
        detail(api.post(BOARDS, json={"name": "x", "doc": board_doc(other)}), 422)
        == "doc: blocks[2]: request.code is a Code shot's"
    )
    short = code_shot("c1", 0, "x", length=40)
    off = code_shot("c2", 48, "y", style="code-styles/neon")
    base, _ = new_board(api, short, off)
    plan = {
        p["block"]: p["reason"]
        for p in ok(api.post(f"{base}/plan", json={"blocks": ["c1", "c2"]}))["blocks"]
    }
    assert plan == {"c1": "Under 2 s", "c2": "Style is off: Plugins"}
    skipped = ok(
        api.post(f"{base}/run", json={"revision": get(api, base)["revision"], "lane": "shots"}), 202
    )["skipped"]
    assert {s["block"]: s["reason"] for s in skipped} == {
        "c1": "Under 2 s",
        "c2": "Style is off: Plugins",
    }


def test_nine_to_write_one_waits_for_a_writer(api, writer):  # noqa: F811
    token = writer_of(writer, *[call("finish")] * 9)
    base, _ = new_board(api, *(code_shot(f"m{i}", 48 * i, f"A map {token}") for i in range(9)))
    plan = ok(api.post(f"{base}/plan", json={"lane": "shots"}))
    assert plan["writers_busy"] >= 1 and all(p["code"] for p in plan["blocks"]), plan
    # Run lane past the slots: every one starts, waits its turn for a writer and lands on its block
    b = get(api, base)
    started = ok(api.post(f"{base}/run", json={"revision": b["revision"], "lane": "shots"}), 202)[
        "started"
    ]
    assert len(started) == 9
    for s in started:
        assert ended(api, s["run_id"])["status"] == "succeeded"
    b = get(api, base)
    assert all(b["status"][f"m{i}"]["status"] == "done" for i in range(9)), b["status"]
