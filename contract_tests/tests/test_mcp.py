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
from helpers import NO_SUCH_ID, QUICK, STUDIO, ok, png_bytes, upload, wait_for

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
    assert {"sessions", "hosts", "models", "get_run", "read_model_guide", "edit_model"} <= set(
        tools
    )  # alpha.13 row 18; edit_model alpha.14 row 5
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

    # alpha.12 row 5 (alpha.13 row 19: edit_take): B's own take starred, unstarred and renamed; A's is the API's 404
    assert "star_take" not in tools
    assert not (tools["edit_take"].get("annotations") or {}).get("destructiveHint")
    got = structured(mcp.tool("edit_take", {"take_id": take_id, "starred": True}))
    assert got["take_id"] == take_id and got["starred"] is True
    assert structured(mcp.tool("get_take", {"take_id": take_id}))["take"]["starred"] is True
    assert (
        structured(mcp.tool("edit_take", {"take_id": take_id, "starred": False}))["starred"]
        is False
    )
    assert structured(mcp.tool("edit_take", {"take_id": take_id, "title": "Fox"}))["title"] == "Fox"
    res = mcp.tool("edit_take", {"take_id": a_run["outputs"][0]["take_id"], "starred": True})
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


def is_404(res: dict) -> bool:
    return bool(res.get("isError")) and "404" in res["content"][0]["text"]


def test_mcp_create_tools(mcp, api_b, anon, tmp_path):
    """alpha.13 rows 11-22 (owner, 2026-12-08: "and also see if we are missing other create mcp"): Create over helm
    mcp — a voice designed and kept without a board, the library (an element, its voice, a delete), a run with
    use, again, preset and count, a video's last frame, Save with the video, names, a workflow variant and a LoRA;
    the reads the Assistant had alone; another user's ids are the API's 404."""
    from test_loras import fixture_file
    from test_timeline import VIDEO, video_inputs

    tools = {t["name"]: t for t in mcp.rpc("tools/list", {})["tools"]}
    new = {"add_to_library", "edit_library_item", "frame_take", "mux_take", "edit_take", "rename_session",
           "save_workflow", "upload_lora", "edit_lora", "hosts", "models", "sessions", "get_run",
           "read_model_guide"}  # fmt: skip
    assert new <= set(tools), new - set(tools)
    for name in ("edit_library_item", "save_workflow", "edit_lora"):
        assert tools[name]["annotations"]["destructiveHint"] is True, name
    for name in ("add_to_library", "frame_take", "mux_take", "rename_session", "upload_lora"):
        assert tools[name]["annotations"]["destructiveHint"] is False, name
    for name in ("hosts", "models", "sessions", "get_run", "read_model_guide"):
        assert tools[name]["annotations"]["readOnlyHint"] is True, name
    assert {"use", "again", "preset", "count"} <= set(
        tools["run_workflow"]["inputSchema"]["properties"]
    )

    # row 18: the reads
    hosts = structured(mcp.tool("hosts", {}))
    assert hosts["hosts"]["hosts"] and all("admin" not in h for h in hosts["hosts"]["hosts"]), hosts
    assert structured(mcp.tool("models", {}))["models"] is not None

    # row 11: a library voice, no board: designed, its run waited for, kept only with consent
    made = structured(mcp.tool("design_voice", {"name": "Narrator", "design": "Male, about 50, calm and low",
                                                "line": "Welcome back. The rain has not stopped since the early hours of this morning."}))  # fmt: skip
    assert made["voice_id"] and made["session_id"] and len(made["started"]) == 1, made
    done = structured(
        mcp.tool("wait_run", {"run_id": made["started"][0]["run_id"], "timeout_s": 120})
    )
    assert done["run"]["status"] == "succeeded", done
    voice_take = done["run"]["outputs"][0]["take_id"]
    refused = mcp.tool("save_voice", {"take_id": voice_take})
    assert refused.get("isError") and "consent" in refused["content"][0]["text"], refused
    kept = structured(mcp.tool("save_voice", {"take_id": voice_take, "consent": True}))
    assert kept == {"voice_id": made["voice_id"], "name": "Narrator"}, kept
    res = mcp.tool(
        "design_voice", {"name": "N", "design": "x", "line": "Hello there.", "revision": 2}
    )
    assert res.get("isError") and "board_id" in res["content"][0]["text"], res
    sessions = structured(mcp.tool("sessions", {"session_id": made["session_id"]}))
    assert sessions["runs"]["runs"][0]["id"] == made["started"][0]["run_id"], sessions

    # rows 12, 13: an element from an upload, its voice set, renamed, then deleted
    pic = tmp_path / "mara.png"
    pic.write_bytes(png_bytes(64, 64))
    image = structured(mcp.tool("upload", {"path": str(pic)}))
    el = structured(mcp.tool("add_to_library", {"kind": "element", "group": "character", "name": "Mara",
                                                "handle": "mara-mcp", "take_ids": [image["id"]], "notes": "red coat"}))  # fmt: skip
    assert (el["kind"], el["handle"], el["text"]) == ("element", "mara-mcp", "red coat"), el
    changed = structured(mcp.tool("edit_library_item", {"item_id": el["id"], "name": "Mara B",
                                                        "voice_id": made["voice_id"]}))  # fmt: skip
    assert (changed["name"], changed["voice_id"], changed["handle"]) == (
        "Mara B",
        made["voice_id"],
        "mara-mcp",
    )
    clone = {"kind": "voice", "name": "Nia", "clip": {"take_id": voice_take}}
    res = mcp.tool("add_to_library", clone)
    assert res.get("isError") and "consent" in res["content"][0]["text"], res
    nia = structured(mcp.tool("add_to_library", clone | {"consent": True}))
    assert (nia["kind"], nia["group"]) == ("voice", "cloned"), nia
    assert structured(mcp.tool("edit_library_item", {"item_id": el["id"], "delete": True})) == {
        "deleted": el["id"]
    }
    theirs = ok(api_b.post(f"{STUDIO}/library", json={"kind": "voice", "group": "designed", "name": "B",
                                                       "voice": {"design": "low"}}), 201)["id"]  # fmt: skip
    for args in ({"name": "Mine"}, {"delete": True}):
        assert is_404(mcp.tool("edit_library_item", {"item_id": theirs} | args))
    assert ok(api_b.get(f"{STUDIO}/library/{theirs}"))["name"] == "B"

    # rows 17, 19: two runs (count; consecutive seeds where the workflow has one: cli and studio unit tests), then again (the take's settings); the take renamed and starred
    two = structured(mcp.tool("run_workflow", {"workflow_id": "echo", "inputs": QUICK, "count": 2}))
    assert len(two["runs"]) == 2 and two["runs"][0]["session_id"] == two["runs"][1]["session_id"], (
        two
    )  # echo has no seed
    first = structured(mcp.tool("wait_run", {"run_id": two["runs"][0]["id"], "timeout_s": 120}))[
        "run"
    ]
    structured(mcp.tool("wait_run", {"run_id": two["runs"][1]["id"], "timeout_s": 120}))
    take = first["outputs"][0]["take_id"]
    again = structured(mcp.tool("run_workflow", {"again": take, "session_id": first["session_id"]}))
    assert (
        again["workflow_id"] == "echo" and again["inputs"]["prompt.text"] == QUICK["prompt.text"]
    ), again
    structured(mcp.tool("wait_run", {"run_id": again["id"], "timeout_s": 120}))
    assert structured(mcp.tool("get_run", {"run_id": again["id"]}))["status"] == "succeeded"
    named = structured(
        mcp.tool("edit_take", {"take_id": take, "title": "Fox one", "starred": True})
    )
    assert (named["title"], named["starred"]) == ("Fox one", True), named
    renamed = structured(
        mcp.tool("rename_session", {"session_id": first["session_id"], "title": "Foxes"})
    )
    assert renamed["title"] == "Foxes"
    theirs_session = ok(api_b.post(f"{STUDIO}/sessions", json={}), 201)["id"]
    assert is_404(mcp.tool("rename_session", {"session_id": theirs_session, "title": "Mine"}))
    assert is_404(
        mcp.tool(
            "run_workflow", {"workflow_id": "echo", "inputs": QUICK, "session_id": theirs_session}
        )
    )
    assert is_404(mcp.tool("design_voice", {"name": "N", "design": "low", "line": "Hello there.",
                                            "session_id": theirs_session}))  # fmt: skip

    # rows 15, 16: a video's last frame as an image take; the voice saved with the video
    vid = structured(mcp.tool("run_workflow", {"workflow_id": VIDEO, "inputs": video_inputs()}))
    vdone = structured(mcp.tool("wait_run", {"run_id": vid["id"], "timeout_s": 120}))["run"]
    video = vdone["outputs"][0]["take_id"]
    frame = structured(mcp.tool("frame_take", {"take_id": video, "at": "last"}))
    assert frame["take_id"], frame
    assert (
        structured(mcp.tool("get_take", {"take_id": frame["take_id"]}))["take"]["kind"] == "image"
    )
    muxed = structured(mcp.tool("mux_take", {"take_id": voice_take, "video_take_id": video}))
    assert muxed["take_id"] and muxed["job"]["kind"] == "mux", muxed
    assert (
        structured(mcp.tool("get_take", {"take_id": muxed["take_id"]}))["take"]["video"][
            "has_audio"
        ]
        is True
    )
    b_take = upload(api_b, anon, png_bytes(64, 64), "b.png")[
        "id"
    ]  # B's take: A's tools get the 404
    for name, args in (("frame_take", {"at": "first"}), ("mux_take", {"video_take_id": video}),
                       ("edit_take", {"starred": True})):  # fmt: skip
        assert is_404(mcp.tool(name, {"take_id": b_take} | args)), name
    for args in ({"kind": "element", "group": "character", "name": "B", "handle": "b-mcp", "take_ids": [b_take]},
                 {"kind": "voice", "name": "B", "clip": {"take_id": b_take}, "consent": True}):  # fmt: skip
        assert is_404(mcp.tool("add_to_library", args)), args

    # row 21: a variant of echo, renamed, its graph saved back (checked first), then deleted
    wf = structured(mcp.tool("save_workflow", {"from": "echo", "title": "Echo mine"}))
    assert (wf["title"], wf["source"]) == ("Echo mine", "mine"), wf
    assert (
        structured(mcp.tool("save_workflow", {"workflow_id": wf["id"], "title": "Echo 2"}))["title"]
        == "Echo 2"
    )
    saved = structured(
        mcp.tool("save_workflow", {"workflow_id": wf["id"], "graph": {"nodes": wf["nodes"]}})
    )
    assert saved["version"] >= 3, saved
    bad = mcp.tool(
        "save_workflow",
        {"workflow_id": wf["id"], "graph": {"nodes": {"Bad Id!": {"kind": "prompt"}}}},
    )
    assert bad.get("isError"), bad
    mine = lambda: [w["id"] for w in structured(mcp.tool("list_workflows", {}))["workflows"]]
    before = mine()
    bad = mcp.tool(
        "save_workflow", {"from": "echo", "graph": {"nodes": {"Bad Id!": {"kind": "prompt"}}}}
    )
    assert bad.get("isError") and mine() == before, bad  # a refused graph leaves no copy
    theirs_wf = ok(api_b.post(f"{STUDIO}/workflows", json={"based_on": "echo"}), 201)["id"]
    for args in ({"workflow_id": theirs_wf, "title": "Mine"}, {"workflow_id": theirs_wf, "delete": True},
                 {"from": theirs_wf}, {"from": theirs_wf, "graph": {"nodes": wf["nodes"]}}):  # fmt: skip
        assert is_404(mcp.tool("save_workflow", args)), args
    assert mine() == before
    assert structured(mcp.tool("save_workflow", {"workflow_id": wf["id"], "delete": True})) == {
        "deleted": wf["id"]
    }

    # row 22: a LoRA uploaded, renamed and deleted
    st = tmp_path / "style.safetensors"
    st.write_bytes(fixture_file("peft", 7))
    lora = structured(mcp.tool("upload_lora", {"path": str(st), "name": "My style"}))
    assert (lora["name"], lora["state"]) == ("My style", "ready"), lora
    assert (
        structured(mcp.tool("edit_lora", {"lora_id": lora["id"], "name": "Style 2"}))["name"]
        == "Style 2"
    )
    assert structured(mcp.tool("edit_lora", {"lora_id": lora["id"], "delete": True})) == {
        "deleted": lora["id"]
    }
    assert is_404(mcp.tool("edit_lora", {"lora_id": lora["id"], "name": "Gone"}))
    from test_loras import uploaded

    theirs_lora = uploaded(api_b, anon, fixture_file("peft", 8), "theirs.safetensors")["id"]
    for args in ({"name": "Mine"}, {"delete": True}):
        assert is_404(mcp.tool("edit_lora", {"lora_id": theirs_lora} | args)), args
    assert ok(api_b.get(f"{STUDIO}/loras/{theirs_lora}"))["name"] != "Mine"
