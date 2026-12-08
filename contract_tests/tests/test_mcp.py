"""helm mcp over stdio (plan 16, docs/plan/16-mcp.md 20.4): the CLI, built from ../cli and signed in as a new user,
runs the echo workflow through the run_workflow tool, waits for it with wait_run and sees its take with get_take
(a thumbnail as image content); another user's take id is a 404 through the tool. Fake mode, no GPU. Needs Go on PATH
(the CLI is built here)."""

import json
import os
import shutil
import subprocess
import wave
from pathlib import Path

import pytest
from conftest import API_KEY, BASE_URL
from helpers import NO_SUCH_ID, QUICK, STUDIO, ok, png_bytes, wait_for

CLI = Path(__file__).resolve().parents[2] / "cli"


class Mcp:
    """One helm mcp process: newline-delimited JSON-RPC on its stdin and stdout."""

    def __init__(self, helm: Path, home: Path):
        env = os.environ | {"HOME": str(home), "HELM_API_KEY": API_KEY}
        self.p = subprocess.Popen(
            [str(helm), "mcp"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True
        )
        self.n = 0
        self.progress: list[str] = []

    def rpc(self, method: str, params: dict) -> dict:
        self.n += 1
        self.p.stdin.write(
            json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n"
        )
        self.p.stdin.flush()
        while line := self.p.stdout.readline():
            msg = json.loads(line)
            if msg.get("method") == "notifications/progress":
                self.progress.append(msg["params"].get("message", ""))
            elif msg.get("id") == self.n:
                assert "error" not in msg, msg
                return msg["result"]
        raise AssertionError(f"helm mcp ended: {self.p.wait(5)}")

    def tool(self, name: str, args: dict) -> dict:
        return self.rpc(
            "tools/call", {"name": name, "arguments": args, "_meta": {"progressToken": name}}
        )


@pytest.fixture(scope="module")
def helm(tmp_path_factory) -> Path:
    if not shutil.which("go"):
        pytest.skip("go is not on PATH: helm mcp is built from ../cli")
    out = tmp_path_factory.mktemp("bin") / "helm"
    subprocess.run(["go", "build", "-o", str(out), "."], cwd=CLI, check=True, timeout=300)
    return out


@pytest.fixture
def mcp(helm, new_user, tmp_path):
    u = new_user("Mcp")
    cfg = tmp_path / ".config" / "helm" / "config.json"
    cfg.parent.mkdir(parents=True)
    cfg.write_text(
        json.dumps(
            {
                "url": BASE_URL,
                "access_token": u["access_token"],
                "refresh_token": u["refresh_token"],
            }
        )
    )
    m = Mcp(helm, tmp_path)
    init = m.rpc(
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "contract", "version": "1"},
        },
    )
    assert init["serverInfo"]["name"] == "helmstudio"
    m.p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n")
    m.p.stdin.flush()
    yield m
    m.p.stdin.close()
    try:
        m.p.wait(10)
    except subprocess.TimeoutExpired:
        m.p.kill()


def structured(res: dict) -> dict:
    assert not res.get("isError"), res
    return res["structuredContent"]


def test_mcp_runs_echo_waits_and_gets_the_take(mcp, api, echo_done):
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"run_workflow", "wait_run", "get_take", "delete_take"} <= set(tools)
    assert "sessions" not in tools  # the assistant's
    assert tools["delete_take"]["annotations"]["destructiveHint"] is True

    run = structured(mcp.tool("run_workflow", {"workflow_id": "echo", "inputs": QUICK}))
    assert run["status"] == "queued" and run["workflow_id"] == "echo"
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))
    assert done["still_running"] is False and done["run"]["status"] == "succeeded", done
    take_id = done["run"]["outputs"][0]["take_id"]

    res = mcp.tool("get_take", {"take_id": take_id})
    assert structured(res)["take"]["id"] == take_id
    images = [c for c in res["content"] if c["type"] == "image"]
    assert len(images) == 1 and images[0]["mimeType"].startswith("image/") and images[0]["data"]

    # user A's take, through B's tool: the API's 404 as a tool error
    a_run = ok(api.get(f"{STUDIO}/runs/{echo_done['run']['id']}"))
    res = mcp.tool("get_take", {"take_id": a_run["outputs"][0]["take_id"]})
    assert res.get("isError") and "404" in res["content"][0]["text"], res

    # alpha.12 row 5: star_take stars and unstars B's own take; A's take is the API's 404
    assert not (tools["star_take"].get("annotations") or {}).get("destructiveHint")
    assert structured(mcp.tool("star_take", {"take_id": take_id, "on": True})) == {
        "take_id": take_id,
        "starred": True,
    }
    assert structured(mcp.tool("get_take", {"take_id": take_id}))["take"]["starred"] is True
    assert structured(mcp.tool("star_take", {"take_id": take_id, "on": False}))["starred"] is False
    res = mcp.tool("star_take", {"take_id": a_run["outputs"][0]["take_id"], "on": True})
    assert res.get("isError") and "404" in res["content"][0]["text"], res


def test_mcp_magic_board_from_empty_to_a_sequence(mcp):
    """plan 16 §20.8: a board made, edited, run on the echo model, looked at and sent, all through helm mcp. No card
    over MCP: edit_board applies at once (destructiveHint, as edit_timeline), run_blocks answers its plan."""
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    magic = {
        "list_boards",
        "create_board",
        "show_board",
        "try_board_edit",
        "edit_board",
        "restore_board",
    }
    magic |= {"plan_board", "run_blocks", "make_views", "board_frame", "send_to_timeline"}
    assert magic <= set(tools)
    assert tools["edit_board"]["annotations"]["destructiveHint"] is True
    assert tools["try_board_edit"]["annotations"]["readOnlyHint"] is True
    assert tools["run_blocks"]["annotations"]["destructiveHint"] is False
    assert "card" not in tools["edit_board"]["description"]

    b = structured(mcp.tool("create_board", {"name": "Mcp board"}))
    bid = b["board_id"]
    assert b["revision"] == 1
    assert bid in [x["id"] for x in structured(mcp.tool("list_boards", {}))["boards"]]
    request = {
        "kind": "video",
        "model": "echo-video",
        "prompt": "a fox",
        "advanced": {"video.delay_ms": 0},
    }
    shot = {"id": "s1", "lane": "shots", "at": 0, "length": 24, "kind": "video", "name": "Shot 1"}
    ops = [
        {"op": "lane_add", "lane": {"id": "shots", "name": "Shots", "role": "shots"}},
        {
            "op": "add",
            "mode": "insert",
            "block": shot | {"request": request, "takes": [], "effects": []},
        },
        {
            "op": "asset_add",
            "asset": {"id": "a1", "kind": "character", "handle": "fox", "name": "Fox"},
        },
    ]
    edit = {"board_id": bid, "base_revision": 1, "ops": ops}
    tried = structured(mcp.tool("try_board_edit", edit))
    assert tried["revision"] == 1 and tried["diff"]["blocks"]["added"] == ["s1"], tried
    done = structured(mcp.tool("edit_board", edit))
    assert done["revision"] == 2 and done["summary"], done
    stale = mcp.tool("edit_board", edit)  # base_revision 1 is stale now
    assert stale.get("isError") and "409" in stale["content"][0]["text"], stale

    shown = structured(mcp.tool("show_board", {"board_id": bid}))
    assert [x["id"] for x in shown["board"]["blocks"]] == ["s1"] and shown["plan"]["blocks"]
    # API 1.114: blocks reads just those whole (request included), no plan; one not on the board is an error
    part = structured(mcp.tool("show_board", {"board_id": bid, "blocks": ["s1"]}))
    assert "plan" not in part and part["board"]["blocks"] == shown["board"]["blocks"], part
    gone = mcp.tool("show_board", {"board_id": bid, "blocks": ["zz"]})
    assert gone.get("isError") and "no block zz" in gone["content"][0]["text"], gone
    plan = structured(mcp.tool("plan_board", {"board_id": bid}))
    assert [x["block"] for x in plan["blocks"]] == ["s1"]
    ran = structured(mcp.tool("run_blocks", {"board_id": bid, "revision": 2, "blocks": ["s1"]}))
    assert ran["plan"]["blocks"][0]["block"] == "s1" and [x["block"] for x in ran["started"]] == [
        "s1"
    ], ran
    views = structured(
        mcp.tool(
            "make_views",
            {"board_id": bid, "revision": ran["revision"], "asset": "a1", "views": ["Front"]},
        )
    )
    assert [x["view"] for x in views["started"]] == ["Front"] and views["seconds"] is None, views
    assert "seconds" in ran and "summary" not in tried, (ran, tried)

    def board():
        v = structured(mcp.tool("show_board", {"board_id": bid}))["board"]
        assets = {a["id"]: a for a in v["assets"]}
        ready = v["blocks"][0]["status"] == "done" and assets["a1"]["sheet"]
        return v if ready else None

    v = wait_for(board, what="the shot and the view done")
    # API 1.126 (contracts/README.md, Places): Magic names, the board as the takes' place, list_places, place
    shot_take = structured(mcp.tool("get_take", {"take_id": v["blocks"][0]["take_ids"][0]}))["take"]
    view_id = next(a for a in v["assets"] if a["id"] == "a1")["sheet"][0][
        "take_id"
    ]  # the agent view: {take_id, view}
    view_take = structured(mcp.tool("get_take", {"take_id": view_id}))["take"]
    assert shot_take["title"] == "Mcp board · Shot 1" and view_take["title"] == "Fox · Front", (
        shot_take["title"],
        view_take["title"],
    )
    assert shot_take["place"] == {"kind": "magic", "id": bid, "title": "Mcp board"}, shot_take
    places = structured(mcp.tool("list_places", {"kind": "magic", "q": "Mcp board"}))["places"]
    assert {"kind": "magic", "id": bid, "title": "Mcp board", "count": 2} in places, places
    found = structured(mcp.tool("search_takes", {"place": bid, "limit": 20}))["takes"]
    assert sorted(t["id"] for t in found) == sorted([shot_take["id"], view_id]), found
    frame = structured(mcp.tool("board_frame", {"board_id": bid, "at": 0.5}))
    assert (
        frame["frame"] == 12 and frame["shown"][0]["block"] == "s1" and frame["shown"][0]["take_id"]
    ), frame

    sent = structured(mcp.tool("send_to_timeline", {"board_id": bid, "revision": v["revision"]}))
    assert sent["send"]["status"] == "done" and sent["plan"]["bakes"] == 0, sent
    back = structured(
        mcp.tool("restore_board", {"board_id": bid, "revision": v["revision"], "to": 1})
    )
    assert back == {"revision": v["revision"] + 1}


def test_mcp_cancel_runs_stops_a_boards_runs(mcp):
    """alpha.6 (owner, 2026-11-27: "yes build it"): cancel_runs over helm mcp stops a board's runs still going, by
    each run's own cancel: the shots lane's two slow echo runs end cancelled; a lane with none going stops nothing."""
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    assert tools["cancel_runs"]["annotations"]["destructiveHint"] is False
    bid = structured(mcp.tool("create_board", {"name": "Mcp stop"}))["board_id"]
    slow = {
        "kind": "video",
        "model": "echo-video",
        "prompt": "rain",
        "advanced": {"video.delay_ms": 3000},
    }
    ops = [{"op": "lane_add", "lane": {"id": "shots", "name": "Shots", "role": "shots"}}]
    ops += [{"op": "add", "mode": "insert", "block": {"id": f"s{i}", "lane": "shots", "at": 24 * i, "length": 24,
             "kind": "video", "name": f"Shot {i}", "request": slow, "takes": [], "effects": []}} for i in (1, 2)]  # fmt: skip
    rev = structured(mcp.tool("edit_board", {"board_id": bid, "base_revision": 1, "ops": ops}))[
        "revision"
    ]
    ran = structured(mcp.tool("run_blocks", {"board_id": bid, "revision": rev, "lane": "shots"}))
    assert len(ran["started"]) == 2, ran
    assert structured(mcp.tool("cancel_runs", {"board_id": bid, "lane": "music"})) == {
        "stopped": []
    }
    got = structured(mcp.tool("cancel_runs", {"board_id": bid, "lane": "shots"}))["stopped"]
    assert sorted(x["block"] for x in got) == ["s1", "s2"] and {x["status"] for x in got} <= {
        "cancelled",
        "running",
    }
    both = mcp.tool("cancel_runs", {"board_id": bid, "lane": "shots", "all": True})
    assert both.get("isError"), both

    def ended():
        v = structured(mcp.tool("show_board", {"board_id": bid}))["board"]
        return v if all(b["status"] != "running" for b in v["blocks"]) else None

    wait_for(ended, timeout=60, what="the stopped runs ended")


def test_mcp_designs_a_voice_and_keeps_it_with_consent(mcp):
    """alpha.6 (owner, 2026-11-28: "yes add voice tools to mcp as well"): design_voice starts at once (no card over
    MCP); save_voice needs consent: true (the voice-rights OK), refused without it, then sets the voice on the asset."""
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"design_voice", "save_voice"} <= set(tools)
    assert "consent" in tools["save_voice"]["inputSchema"]["properties"]
    bid = structured(mcp.tool("create_board", {"name": "Mcp voices"}))["board_id"]
    add = {
        "op": "asset_add",
        "asset": {"id": "mara", "kind": "character", "handle": "mara", "name": "Mara"},
    }
    rev = structured(mcp.tool("edit_board", {"board_id": bid, "base_revision": 1, "ops": [add]}))[
        "revision"
    ]
    line = "Hello, I am Mara, and I have walked these hills for sixty long years."
    made = structured(mcp.tool("design_voice", {"board_id": bid, "revision": rev, "asset": "mara",
                                                "design": "Female, about 60, low and warm", "line": line}))  # fmt: skip
    assert made["voice_id"] and len(made["started"]) == 1, made
    done = structured(
        mcp.tool("wait_run", {"run_id": made["started"][0]["run_id"], "timeout_s": 120})
    )
    assert done["run"]["status"] == "succeeded", done
    keep = {
        "board_id": bid,
        "revision": rev,
        "asset": "mara",
        "take_id": done["run"]["outputs"][0]["take_id"],
    }
    refused = mcp.tool("save_voice", keep)
    assert refused.get("isError") and "consent" in refused["content"][0]["text"], refused
    kept = structured(mcp.tool("save_voice", keep | {"consent": True}))
    assert kept["voice_id"] == made["voice_id"] and kept["revision"] == rev + 1, kept
    assets = structured(mcp.tool("show_board", {"board_id": bid}))["board"]["assets"]
    assert assets[0]["voice_id"] == made["voice_id"]


def test_mcp_alpha12_coverage(mcp, api_b, tmp_path):
    """alpha.12 row 36: upload takes a sound (its length read from the WAV), search_takes sorts by longest,
    a sequence is renamed, duplicated and deleted, and a batch's controls are tools (stop and delete destructive)."""
    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"batch_control", "stop_batch", "manage_timeline", "delete_timeline"} <= set(tools)
    for name in ("stop_batch", "delete_timeline"):
        assert tools[name]["annotations"]["destructiveHint"] is True
    assert tools["batch_control"]["annotations"]["destructiveHint"] is False
    assert "longest" in tools["search_takes"]["inputSchema"]["properties"]["order"]["enum"]

    song = tmp_path / "song.wav"
    with wave.open(str(song), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 72000)  # 1.5 s
    take = structured(mcp.tool("upload", {"path": str(song), "sound": "music"}))
    assert (take["kind"], take["sound"], take["audio"]["duration_s"]) == ("audio", "music", 1.5), (
        take
    )
    pic = tmp_path / "pic.png"
    pic.write_bytes(png_bytes(64, 64))
    image = structured(mcp.tool("upload", {"path": str(pic)}))
    longest = structured(mcp.tool("search_takes", {"order": "longest"}))["takes"]
    assert [t["id"] for t in longest] == [take["id"], image["id"]], longest

    seq = structured(mcp.tool("add_to_timeline", {"take_ids": [image["id"]], "name": "Cut"}))
    renamed = structured(mcp.tool("manage_timeline", {"timeline_id": seq["id"], "action": "rename", "name": "Cut 2"}))  # fmt: skip
    assert renamed["name"] == "Cut 2"
    copy = structured(
        mcp.tool("manage_timeline", {"timeline_id": seq["id"], "action": "duplicate"})
    )
    assert copy["id"] != seq["id"] and copy["name"] == "Cut 2 clone", copy
    assert structured(mcp.tool("delete_timeline", {"timeline_id": copy["id"]})) == {
        "deleted": copy["id"]
    }
    names = [t["id"] for t in structured(mcp.tool("list_timelines", {}))["timelines"]]
    assert names == [seq["id"]], names

    # a batch's controls reach the API: an unknown batch is its 404 as a tool error
    for name, args in (("batch_control", {"action": "pause"}), ("stop_batch", {})):
        res = mcp.tool(name, {"batch_id": NO_SUCH_ID} | args)
        assert res.get("isError") and "404" in res["content"][0]["text"], res
    # another user's sequence is a 404, as is one that does not exist
    theirs = ok(api_b.post(f"{STUDIO}/timelines", json={}), 201)["id"]
    for tid in (theirs, NO_SUCH_ID):
        for name, args in (
            ("manage_timeline", {"action": "rename", "name": "Mine"}),
            ("delete_timeline", {}),
        ):
            res = mcp.tool(name, {"timeline_id": tid} | args)
            assert res.get("isError") and "404" in res["content"][0]["text"], res
    assert ok(api_b.get(f"{STUDIO}/timelines/{theirs}"))["name"] != "Mine"
