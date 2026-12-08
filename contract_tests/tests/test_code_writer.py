"""Code shots: the writer (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer") end to end on the
fake stack: POST /code/shots holds the run while pipelines' writer (the Assistant's model on the fake OpenAI server,
scripted with `when`) works in code_service's real workspace (Cutline's starter, check, stills), then studio releases
it with its bundle to the fake echo-code render and it becomes a take with Take.code and its bundle. Stills first
waits, Fix runs a round and waits again, Render goes on; Stop while it waits cancels it; a model without tools fails
the shot; the Assistant makes one through make_code_shot (its card, then the Yes) and helm mcp through make_code_shot,
wait_run (back at the stills) and code_shot_go. Serial: it sets the Assistant and scripts the fake server. The code
container reaches the object store's S3 port only (through code-s3), never SeaweedFS's other APIs. Edit (plan 59 phase
4): a code take re-rendered from its own code (no writer, 0 tokens) and edited with a change, each a version of the
take; a shot whose tokens ran out keeps its page and Fix makes a new shot from it (a failed Edit's Fix stays in the
take's stack); a render made to fail once retries and draws only the chunk it had not stored. Plan 59 phase 5: a page
that errs keeps its page too, and Fix makes a new shot from it; a style pack of yours (a .zip in the test
~/.helm/plugins) is listed off, a broken one broken, and once on a shot is written in the workspace from the zip. Plan
59 phase 6: a shot with sound waits at step sound for its chained music and effect runs (the fake echo-music and
echo-sound, runs of its session), then renders with them muxed: its take has sound, its manifest the page's cues.
Alpha.11 row 20: Free, the last style, over an echo-video clip: as long as the clip, its stills drawn over the clip's
frames in the workspace, its take keeping the clip's sound."""

import json
import uuid
from pathlib import Path

import httpx
import pytest
from helpers import (
    STUDIO,
    detail,
    docker_exec,
    new_session,
    ok,
    png_bytes,
    sse,
    start_run,
    take_of_run,
    upload,
    wait_for,
    wait_run,
)
from test_director import fake, fake_ctl, provider, server_body  # noqa: F401  (fake_ctl is a fixture)
from test_mcp import helm, mcp, structured  # noqa: F401  (fixtures)

SHOTS = f"{STUDIO}/code/shots"
SETTINGS = f"{STUDIO}/admin/assistant"
WRITER = (
    "You write a code shot"  # the writer's system prompt starts so (pipelines code_writer.SYSTEM)
)
ASSISTANT = "You are the assistant inside helmstudio"
SMALL = {"width": 1280, "height": 720, "fps": 24, "length_s": 2}


@pytest.fixture(scope="module")
def writer(admin, fake_ctl):  # noqa: F811
    """The Assistant on (the writer is its model), `code-<tag>` on the fake as a local server; off again after."""
    model = f"code-{uuid.uuid4().hex[:8]}"
    with provider(admin, f"srv-{model}", server_body(model)) as name:
        ok(admin.put(SETTINGS, json={"enabled": True, "provider": name}))
        try:
            yield model
        finally:
            ok(admin.put(SETTINGS, json={"enabled": False}))


def script(model: str, *turns: dict, who: str = WRITER) -> str:
    """Queue turns taken only by requests holding `who` (the writer: a token its shot's prompt carries, so another
    test's writer never takes them); returns the token."""
    fake("POST", "/__script", {model: [t | {"when": who} for t in turns]})
    return who


def writer_of(model: str, *turns: dict) -> str:
    """Turns for one shot's writer; its prompt must end with the returned token."""
    return script(model, *turns, who=f"shot-{uuid.uuid4().hex[:10]}")


def call(tool: str, **args) -> dict:
    return {"tool_calls": [{"tool": tool, "args": args}]}


def finish() -> dict:
    """A writer's last turn: it changes the page (every style's index.html has one </body>), then finishes; a finish
    with the starter unchanged is refused (the starter guard)."""
    edit = {
        "path": "index.html",
        "edits": [{"find": "</body>", "replace": "<!-- the shot -->\n</body>"}],
    }
    return {"tool_calls": [{"tool": "edit_file", "args": edit}, {"tool": "finish", "args": {}}]}


def run_of(client: httpx.Client, run_id: str) -> dict:
    return ok(client.get(f"{STUDIO}/runs/{run_id}"))


def waiting(client: httpx.Client, run_id: str, round_: int = 0) -> dict:
    return wait_for(
        lambda: (
            (r := run_of(client, run_id))["code"]["step"] == "wait"
            and r["code"]["round"] == round_
            and r
        ),
        timeout=120,
        what=f"code shot {run_id} at its stills (round {round_})",
    )


def ended(client: httpx.Client, run_id: str) -> dict:
    return wait_for(
        lambda: (
            (r := run_of(client, run_id))["status"] in ("succeeded", "failed", "cancelled") and r
        ),
        timeout=180,
        what=f"code shot {run_id}",
    )


def test_a_code_shot_is_written_and_rendered_into_a_take(api, writer):
    token = writer_of(writer, call("check"), finish())
    body = {"style": "cutline", "prompt": f"Opening titles for a film about a lighthouse keeper {token}",
            "texts": {"title": "The Keeper"}, "stills_first": False} | SMALL  # fmt: skip
    plan = ok(api.post(SHOTS, json=body | {"plan": True}))
    assert plan["code"]["budget"] == 300000 and plan["code"]["fits"] is None and plan["host"]
    run = ok(api.post(SHOTS, json=body), 202)
    assert (
        run["status"] == "queued"
        and run["code"]["step"] == "write"
        and run["code"]["writer"]["model"] == writer
    )
    done = ended(api, run["id"])
    assert done["status"] == "succeeded", done
    code = done["code"]
    assert code["step"] == "render" and code["tokens_in"] > 0 and code["style"]["name"] == "cutline"
    take = take_of_run(api, run["id"])
    assert (
        take["code"]["run_id"] == run["id"]
        and take["code"]["dim"] == "2d"
        and take["code"]["tokens"] > 0
    )
    bundle = ok(api.get(f"{STUDIO}/takes/{take['id']}/code"))
    m = bundle["manifest"]
    assert (
        m["entry"] == "index.html"
        and m["style"]["name"] == "cutline"
        and m["writer"]["model"] == writer
    )
    assert (m["width"], m["height"], m["fps"]) == (1280, 720, 24) and "index.html" in [
        f["path"] for f in m["files"]
    ]
    assert httpx.get(bundle["url"], timeout=10).content[:2] == b"PK"


def test_a_code_shot_with_sound_gets_music_and_effects_at_its_cues(api, writer):
    token = writer_of(writer, finish())
    body = {"style": "cutline", "prompt": f"Titles with sound {token}", "stills_first": False,
            "sound": "music_effects", "texts": {"title": "The Keeper"}} | SMALL  # fmt: skip
    assert ok(api.post(SHOTS, json=body | {"plan": True}))["code"]["sound_s"] > 0
    run = ok(api.post(SHOTS, json=body), 202)
    done = ended(api, run["id"])
    assert done["status"] == "succeeded", done
    assert done["code"]["sound"] == "music_effects" and len(done["code"]["sound_runs"]) == 2
    chained = [run_of(api, r) for r in done["code"]["sound_runs"]]
    assert [c["workflow_id"] for c in chained] == ["echo-music", "echo-sound"]
    assert all(c["status"] == "succeeded" and c["session_id"] == run["session_id"] for c in chained)
    take = take_of_run(api, run["id"])
    assert take["video"]["has_audio"] is True and take["code"]["sound"] == "music_effects"
    m = ok(api.get(f"{STUDIO}/takes/{take['id']}/code"))["manifest"]
    assert m["events"] and {e["type"] for e in m["events"]} == {"hit"}  # the page's cues, packed
    # Off (the default) makes none
    quiet = ok(
        api.post(
            SHOTS,
            json=body | {"sound": "off", "prompt": f"Quiet {writer_of(writer, finish())}"},
        ),
        202,
    )
    q = ended(api, quiet["id"])
    assert q["status"] == "succeeded" and "sound_runs" not in q["code"]
    assert take_of_run(api, quiet["id"])["video"]["has_audio"] is False


def test_an_effects_line_adds_an_effect_beside_the_styles(api, writer):
    # plan 63 row 2: "Effects: gull: a seagull cry" is one more effect run, and cmd.code.write's effects reach the brief
    token = writer_of(writer, finish())
    body = {"style": "cutline", "prompt": f"Titles by the sea\nEffects: gull: a seagull cry\n{token}",
            "stills_first": False, "sound": "music_effects", "texts": {"title": "The Keeper"}} | SMALL  # fmt: skip
    run = ok(api.post(SHOTS, json=body), 202)
    done = ended(api, run["id"])
    assert done["status"] == "succeeded", done
    chained = [run_of(api, r) for r in done["code"]["sound_runs"]]
    assert [c["workflow_id"] for c in chained] == ["echo-music", "echo-sound", "echo-sound"]
    briefs = [
        str(r["body"]["messages"]) for r in fake("GET", "/__requests") if r["model"] == writer
    ]
    assert any(token in b and '"gull": "a seagull cry"' in b for b in briefs)
    # plan 62 G12: the take names the shot's prompt in What went in
    assert take_of_run(api, run["id"])["made_with"]["prompt"] == body["prompt"]


def test_stills_first_waits_then_a_fix_round_then_render(api, writer):
    token = writer_of(writer, finish(), finish())
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"End credits {token}", "stills_first": True,
                                   "texts": {"credits": ["Written by Ana", "Music by Leo"]}} | SMALL), 202)  # fmt: skip
    first = waiting(api, run["id"])
    assert len(first["code"]["stills"]) == 6 and first["progress"]["phase"] == "Preview · waiting"
    assert httpx.get(first["code"]["stills"][0]["url"], timeout=10).content[:3] == b"\xff\xd8\xff"
    assert (
        api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "fix"}).status_code == 422
    )  # no note
    ok(
        api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "fix", "note": "bigger names"}),
        202,
    )
    again = waiting(api, run["id"], 1)
    assert (
        again["progress"]["phase"] == "Fixing 1/3 · waiting"
        and again["progress"]["phase_id"] == "fix"
    )
    ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}), 202)
    assert api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}).status_code == 409
    assert ended(api, run["id"])["status"] == "succeeded"


def test_stop_while_it_waits_cancels_it(api, api_b, writer):
    token = writer_of(writer, finish())
    run = ok(
        api.post(
            SHOTS,
            json={"style": "cutline", "prompt": f"A card {token}", "stills_first": True} | SMALL,
        ),
        202,
    )
    waiting(api, run["id"])
    assert (
        api_b.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}).status_code == 404
    )
    assert api_b.post(f"{STUDIO}/runs/{run['id']}/cancel").status_code == 404
    ok(api.post(f"{STUDIO}/runs/{run['id']}/cancel"), 202)
    assert run_of(api, run["id"])["status"] == "cancelled"
    assert api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}).status_code == 409


def test_a_model_without_tools_fails_the_shot(api, writer):
    token = writer_of(writer, {"content": "Here is your page: <html></html>"})
    run = ok(
        api.post(
            SHOTS,
            json={"style": "cutline", "prompt": f"A card {token}", "stills_first": False} | SMALL,
        ),
        202,
    )
    done = ended(api, run["id"])
    assert (done["status"], done["error"]) == (
        "failed",
        "Writer can't use tools: pick another model",
    )


def test_the_assistant_makes_a_code_shot(api, writer):
    magic = f"{STUDIO}/magic/settings"
    token = f"shot-{uuid.uuid4().hex[:10]}"
    shot = {
        "style": "cutline",
        "prompt": f"A title card that says Hello {token}",
        "stills_first": False,
    } | SMALL
    # the Assistant's turns first: its second prompt holds the token too (the call it made), so it must meet its own
    # answer before the writer's
    script(
        writer, call("make_code_shot", **shot), {"content": "It is being written."}, who=ASSISTANT
    )
    script(writer, finish(), who=token)
    try:
        ok(api.put(magic, json={"ask_above_gpu_minutes": 0}))  # every run asks first
        chat = ok(api.post(f"{STUDIO}/assistant/threads", json={"client_id": "code-tab"}), 201)
        url = f"{STUDIO}/assistant/threads/{chat['id']}"
        screen = {"route": "/create", "ids": {}, "roles": ["user"], "as_of": "2026-12-06T10:00:00Z", "hidden": False,
                  "actions": ["navigate", "await"], "fields": {}}  # fmt: skip
        ok(api.post(f"{url}/messages", json={"kind": "message", "client_id": "code-tab", "text": "Make a title card",
                                             "screen": screen}), 202)  # fmt: skip

        def card():
            got = ok(api.get(url))
            cards = [
                e["card"]
                for e in got["entries"]
                if e["kind"] == "card" and e["card"]["state"] == "waiting"
            ]
            return cards[0] if cards else None

        c = wait_for(card, timeout=60, what="the make_code_shot card")
        assert c["kind"] == "magic_run", c
        ok(api.post(f"{url}/messages", json={"kind": "answer", "client_id": "code-tab", "card_id": c["id"],
                                             "answer": "yes"}), 202)  # fmt: skip
        wait_for(
            lambda: ok(api.get(url))["state"] == "idle", timeout=60, what="the assistant's answer"
        )
    finally:
        ok(api.put(magic, json={"ask_above_gpu_minutes": 10}))
        if (
            "url" in locals()
        ):  # no idle chat left behind: a later test's New chat would summarize it on its model
            api.delete(url)
    runs = [r for s in ok(api.get(f"{STUDIO}/sessions"))["sessions"][:3]
            for r in ok(api.get(f"{STUDIO}/sessions/{s['id']}/runs"))["runs"] if r.get("code")]  # fmt: skip
    newest = max(runs, key=lambda r: r["created_at"])
    assert ended(api, newest["id"])["status"] == "succeeded"


def test_helm_mcp_makes_waits_at_the_stills_and_renders(mcp, writer):  # noqa: F811
    token = writer_of(writer, finish())
    tools = {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"code_styles", "code_style_guide", "make_code_shot", "code_shot_go"} <= tools
    styles = structured(mcp.tool("code_styles", {}))["styles"]
    assert (
        [s["name"] for s in styles][::16] == ["cutline", "free"]
        and len(styles) == 17
        and styles[0]["thumb_url"]
    )
    assert httpx.get(styles[0]["thumb_url"], timeout=10).status_code == 200
    guide = structured(mcp.tool("code_style_guide", {"pack": "code-styles", "name": "cutline"}))
    assert guide["title"] == "Cutline" and guide["text"].startswith("#"), guide
    run = structured(
        mcp.tool(
            "make_code_shot",
            {"style": "cutline", "prompt": f"Credits {token}", "stills_first": True} | SMALL,
        )
    )
    got = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))
    assert got.get("waiting") is True and got["run"]["code"]["step"] == "wait", got
    structured(mcp.tool("code_shot_go", {"run_id": run["id"], "action": "render"}))
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 180}))
    assert done["run"]["status"] == "succeeded", done


PORTS = """
import json, socket
def tcp(h, p):
    try:
        socket.create_connection((h, p), timeout=2).close(); return "open"
    except Exception as e: return type(e).__name__
print(json.dumps({str(p): tcp("seaweedfs", p) for p in (8333, 8888, 9333, 8080)} | {"code-s3": tcp("code-s3", 8333)}))
"""


def test_code_reaches_the_stores_s3_port_only():
    try:
        out = json.loads(docker_exec("code", "python", "-c", PORTS))
    except RuntimeError as e:
        pytest.skip(f"the code container is not reachable with docker exec: {e}")
    assert out.pop("code-s3") == "open" and "open" not in out.values(), (
        out
    )  # filer, master, volume: unreachable


def made(api: httpx.Client, writer: str) -> tuple[dict, dict, str]:
    """A small code shot written by the fake writer and rendered: its run, its take and its writer's token."""
    token = writer_of(writer, finish())
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"Titles {token}", "stills_first": False,
                                   "texts": {"title": "North Pier"}} | SMALL), 202)  # fmt: skip
    assert ended(api, run["id"])["status"] == "succeeded"
    return run, take_of_run(api, run["id"]), token


def test_an_svg_take_is_a_code_shots_input_as_svg(api, anon, writer):
    """Plan 65 phase 5: an SVG take (the fake To SVG) as Cutline's logo is copied as its .svg, not its poster."""
    sid = new_session(api, "SVG input")["id"]
    src = upload(api, anon, png_bytes(48, 48), "mark.png")
    svg = start_run(
        api, sid, {"to_svg.source": {"take_id": src["id"]}, "to_svg.delay_ms": 0}, "echo-to-svg"
    )
    assert wait_run(api, svg["id"])["status"] == "succeeded"
    mark = take_of_run(api, svg["id"])
    assert mark["format"] == "svg"
    token = writer_of(writer, finish())
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"The mark drawn on {token}", "stills_first": False,
                                   "texts": {"title": "North"}, "inputs": {"logo": mark["id"]}} | SMALL), 202)  # fmt: skip
    assert ended(api, run["id"])["status"] == "succeeded"
    m = ok(api.get(f"{STUDIO}/takes/{take_of_run(api, run['id'])['id']}/code"))["manifest"]
    assert [i["path"] for i in m["inputs"]] == ["inputs/logo.svg"], m["inputs"]


def test_a_code_take_is_re_rendered_and_edited(api, api_b, anon, writer):
    run, take, token = made(api, writer)
    edit = f"{STUDIO}/takes/{take['id']}/code-edit"
    plan = ok(api.post(edit, json={"fps": 30, "plan": True}))
    assert plan["code"]["tokens"] == 0 and plan["code"]["fits"] is None
    assert api_b.post(edit, json={}).status_code == 404
    pic = upload(api, anon, png_bytes(16, 16), "pic.png")["id"]
    assert detail(api.post(f"{STUDIO}/takes/{pic}/code-edit", json={}), 422) == "Not a code shot"
    # a re-render: no writer, 0 tokens, the new size; its take a version of the take
    again = ok(api.post(edit, json={"fps": 30, "texts": {"title": "South Pier"}}), 202)
    assert again["code"]["writer"] is None and again["session_id"] == run["session_id"]
    assert ended(api, again["id"])["status"] == "succeeded"
    t2 = take_of_run(api, again["id"])
    assert t2["parents"][:1] == [take["id"]] and t2["stack_id"] == take["stack_id"]
    assert t2["code"]["writer"] is None and t2["code"]["tokens"] == 0 and t2["video"]["fps"] == 30
    m = ok(api.get(f"{STUDIO}/takes/{t2['id']}/code"))["manifest"]
    assert m["texts"] == {"title": "South Pier"} and m["fps"] == 30 and m["writer"] is None
    # with a change: the writer edits the page it had (its brief repeats the shot's prompt, so its token)
    script(writer, finish(), who=token)
    changed = ok(api.post(edit, json={"change": "end on a black card", "stills_first": False}), 202)
    assert changed["code"]["writer"]["model"] == writer
    assert ended(api, changed["id"])["status"] == "succeeded"
    assert take_of_run(api, changed["id"])["parents"][:1] == [take["id"]]


def test_a_spent_budget_keeps_the_page_and_fix_makes_a_new_shot(api, writer):
    # the page changed first (a page still the starter is never kept, alpha.11 row 40), then the budget spent
    edit = {"find": "</body>", "replace": "<!-- begun -->\n</body>"}
    token = writer_of(writer, call("edit_file", path="index.html", edits=[edit]),
                      call("check") | {"usage": {"prompt_tokens": 400_000}}, finish())  # fmt: skip
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"A long roll {token}", "stills_first": False}
                      | SMALL), 202)  # fmt: skip
    done = ended(api, run["id"])
    assert (done["status"], done["error"]) == ("failed", "Token budget spent") and done["code"][
        "kept"
    ] is True
    fix = {"action": "fix", "note": "fewer names"}
    new = ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json=fix), 202)
    assert new["id"] != run["id"] and new["code"]["step"] == "write"
    assert ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json=fix), 202)["id"] == new["id"]  # once
    assert ended(api, new["id"])["status"] == "succeeded"


def test_a_fix_of_a_failed_edit_stays_in_the_takes_stack(api, writer):
    _, take, token = made(api, writer)
    # the Edit's writer spends its budget (its brief repeats the shot's prompt, so its token); the Fix's finishes
    script(writer, call("check") | {"usage": {"prompt_tokens": 400_000}}, finish(), who=token)
    edit = ok(api.post(f"{STUDIO}/takes/{take['id']}/code-edit", json={"change": "a longer roll",
                                                                      "stills_first": False}), 202)  # fmt: skip
    failed = ended(api, edit["id"])
    assert (failed["status"], failed["code"]["kept"]) == ("failed", True), failed
    fixed = ok(
        api.post(f"{STUDIO}/runs/{edit['id']}/code", json={"action": "fix", "note": "fewer names"}),
        202,
    )
    # placed before it is answered: host and position as a read has them
    seen = run_of(api, fixed["id"])
    placed = (seen.get("host"), seen.get("position"))
    assert (fixed.get("host"), fixed.get("position")) == placed, (fixed, seen)
    assert ended(api, fixed["id"])["status"] == "succeeded"
    t3 = take_of_run(api, fixed["id"])
    assert t3["parents"][:1] == [take["id"]] and t3["stack_id"] == take["stack_id"], t3


def test_a_render_made_to_fail_once_retries_only_the_missing_chunk(api, writer):
    token = writer_of(writer, finish())
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"Credits {token}", "stills_first": True}
                      | SMALL | {"length_s": 4}), 202)  # fmt: skip
    waiting(api, run["id"])
    try:  # the fake render fails chunk 2 of this run once (runner_service packs/echo fake.code)
        docker_exec(
            "runner",
            "sh",
            "-c",
            f"mkdir -p /tmp/echo-code-fail && echo 2 > /tmp/echo-code-fail/{run['id']}",
        )
    except RuntimeError as e:
        pytest.skip(f"the fake runner is not reachable with docker exec: {e}")
    ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}), 202)
    failed = ended(api, run["id"])
    assert (failed["status"], failed["error"]) == ("failed", "render: Chunk 2 failed: made to fail")
    assert [c["k"] for c in failed["progress"]["chunks_done"]] == [1]
    retried = ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "retry"}), 202)
    assert retried["attempt"] == 2 and retried["status"] == "queued"
    sid = run["session_id"]

    def succeeded(frames):
        return any(f["data"]["run_id"] == run["id"] and f["event"] == "status"
                   and f["data"]["data"]["status"] == "succeeded" for f in frames)  # fmt: skip

    mine = [f["data"] for f in sse(api, sid, succeeded) if f["data"]["run_id"] == run["id"]]
    queued = max(
        i for i, e in enumerate(mine) if e["type"] == "status" and e["data"]["status"] == "queued"
    )
    drawn = {
        e["data"]["chunk"]["k"]
        for e in mine[queued:]
        if e["type"] == "progress" and "chunk" in e["data"]
    }
    assert drawn == {2}, drawn  # chunk 1 kept from the first attempt
    assert take_of_run(api, run["id"])["video"]["frames"] == 96  # 4 s at 24 fps: two chunks


PLUGINS = f"{STUDIO}/admin/plugins"
CUTLINE_JS = (
    Path(__file__).parents[2] / "plugins/code-styles/styles/cutline/cutline.js"
).read_text()


def test_a_page_error_keeps_the_page_and_fix_makes_a_new_shot(api, writer):
    # the writer breaks the page (no render(t)); the Fix's writer puts the starter back
    token = writer_of(writer, call("write_file", path="cutline.js", text="window.READY = true;"), finish(),
                      call("write_file", path="cutline.js", text=CUTLINE_JS), finish())  # fmt: skip
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"A card {token}", "stills_first": False}
                      | SMALL), 202)  # fmt: skip
    done = ended(api, run["id"])
    assert done["status"] == "failed" and done["error"].startswith("Page error"), done
    assert done["code"]["kept"] is True
    new = ok(
        api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "fix", "note": "draw again"}),
        202,
    )
    assert ended(api, new["id"])["status"] == "succeeded"


def test_a_style_pack_of_yours_is_listed_turned_on_and_written_from(admin, api, writer):
    got = {p["name"]: p for p in ok(admin.get(PLUGINS))["plugins"]}
    built = got["code-styles"]
    assert (built["origin"], built["status"], built["licence"]) == ("built_in", "on", "Apache-2.0")
    assert [s["name"] for s in built["styles"]] == [
        "cutline",
        "brushtale",
        "hand-crank",
        "foldstage",
        "tabletop",
        "lampshade",
        "leadlight",
        "gougework",
        "blackout",
        "facetland",
        "deepfield",
        "eightfold",
        "routeworn",
        "chalkline",
        "wordbeat",
        "vector",
        "free",
    ]
    assert {s["dim"] for s in built["styles"]} == {"2d", "3d"} and all(
        s["thumb_url"] and s["for"] for s in built["styles"]
    )
    mine, bad = got["fake-styles"], got["bad-styles"]
    assert (mine["origin"], mine["status"], [s["name"] for s in mine["styles"]]) == (
        "yours",
        "off",
        ["paper"],
    )
    assert (bad["kind"], bad["status"]) == (
        "code-styles",
        "broken",
    ) and "outside its folder" in bad["problem"]
    styles = lambda: [
        s["pack"] + "/" + s["name"] for s in ok(api.get(f"{STUDIO}/code/styles"))["styles"]
    ]
    assert "fake-styles/paper" not in styles()
    assert detail(
        api.post(SHOTS, json={"style": "fake-styles/paper", "prompt": "x"} | SMALL), 422
    ) == ("Style is off: Plugins")
    # alpha.11 row 18: a style's guide (Open guide): a user's only while its pack is on, an admin's also while off
    guide = lambda who, pack, name: who.get(f"{STUDIO}/code/styles/{pack}/{name}/guide")
    assert detail(guide(api, "fake-styles", "paper"), 404) == "No style fake-styles/paper"
    assert ok(guide(admin, "fake-styles", "paper"))["name"] == "paper"
    g = ok(guide(api, "code-styles", "cutline"))
    assert (g["title"], g["text"].startswith("#")) == ("Cutline", True)
    detail(guide(api, "code-styles", "nope"), 404)
    ok(admin.put(f"{PLUGINS}/fake-styles", json={"enabled": True}))
    try:
        assert "fake-styles/paper" in styles()
        # the picker's order: the built-in pack, then yours; the built-in styles' loops, none on paper
        listed = ok(api.get(f"{STUDIO}/code/styles"))
        assert [(p["name"], p["origin"]) for p in listed["packs"]][:1] == [
            ("code-styles", "built_in")
        ]
        assert ("fake-styles", "yours") in [(p["name"], p["origin"]) for p in listed["packs"]]
        assert [s["pack"] for s in listed["styles"]][:16] == ["code-styles"] * 16
        by = {s["pack"] + "/" + s["name"]: s for s in listed["styles"]}
        assert "loop_url" not in by["fake-styles/paper"]
        assert httpx.get(by["code-styles/cutline"]["loop_url"], timeout=10).status_code == 200
        token = writer_of(writer, call("check"), finish())
        run = ok(api.post(SHOTS, json={"style": "fake-styles/paper", "prompt": f"A title {token}",
                                       "texts": {"title": "Paper"}, "stills_first": False} | SMALL), 202)  # fmt: skip
        done = ended(api, run["id"])
        assert done["status"] == "succeeded", done
        m = ok(api.get(f"{STUDIO}/takes/{take_of_run(api, run['id'])['id']}/code"))["manifest"]
        assert m["style"] == {"pack": "fake-styles", "name": "paper", "version": "0.1.0"}
        assert "paper.js" in [f["path"] for f in m["files"]]
        # your newest code take's style is first in Recent (Take.code.style)
        assert ok(api.get(f"{STUDIO}/code/styles"))["recent"][0] == "fake-styles/paper"
    finally:
        ok(admin.put(f"{PLUGINS}/fake-styles", json={"enabled": False}))
    assert (
        "fake-styles/paper" not in ok(api.get(f"{STUDIO}/code/styles"))["recent"]
    )  # off: left out


# an echo-video clip with sound: 73 frames at 24 fps (3.04 s)
CLIP = {"video.steps": 1, "video.delay_ms": 0, "prompt.text": "a harbour, under a code shot", "canvas.width": 1024,
        "canvas.height": 576, "duration.frames": 73}  # fmt: skip


def test_free_over_a_clip_is_the_clips_length_and_keeps_its_sound(api, writer):
    assert "free" in [s["name"] for s in ok(api.get(f"{STUDIO}/code/styles"))["styles"]]
    session = new_session(api, "Contract free")
    made = wait_run(api, start_run(api, session["id"], CLIP, "echo-video")["id"])
    assert made["status"] == "succeeded", made.get("error")
    clip = made["outputs"][0]["take_id"]
    token = writer_of(writer, call("check"), finish())
    body = {"style": "free", "prompt": f"A lower third over the clip: Pier 4 {token}", "inputs": {"under": clip},
            "texts": {"title": "Pier 4"}, "width": 1280, "height": 720, "fps": 24, "stills_first": True,
            "session_id": session["id"]}  # fmt: skip
    run = ok(api.post(SHOTS, json=body), 202)
    # no length_s: the clip's length
    assert [v for k, v in run["inputs"].items() if k.endswith(".frames")] == [73]
    first = waiting(api, run["id"])
    # drawn in the workspace over the clip's frames, cut on demand
    assert len(first["code"]["stills"]) == 6
    assert httpx.get(first["code"]["stills"][0]["url"], timeout=10).content[:3] == b"\xff\xd8\xff"
    ok(api.post(f"{STUDIO}/runs/{run['id']}/code", json={"action": "render"}), 202)
    done = ended(api, run["id"])
    assert done["status"] == "succeeded", done
    take = take_of_run(api, run["id"])
    # Sound off: the clip's own sound
    assert take["video"]["frames"] == 73 and take["video"]["has_audio"] is True
    m = ok(api.get(f"{STUDIO}/takes/{take['id']}/code"))["manifest"]
    assert m["style"]["name"] == "free" and [(i["path"], i["kind"]) for i in m["inputs"]] == [
        ("inputs/under", "video")
    ]
    assert f"/code/{run['id']}/in/under" in m["inputs"][0]["key"]


def test_a_writer_that_leaves_the_starter_is_asked_once_then_the_shot_fails(api, writer):
    """2026-12-06: a Foldstage shot rendered the starter's sample scene: a finish with the page as the style gave it
    is answered once, a second fails the shot."""
    token = writer_of(writer, call("check"), call("finish"), call("finish"))
    run = ok(api.post(SHOTS, json={"style": "cutline", "prompt": f"A laptop reveal {token}",
                                   "stills_first": False} | SMALL), 202)  # fmt: skip
    done = ended(api, run["id"])
    assert (done["status"], done["error"]) == (
        "failed",
        "Page unchanged: the writer did not use the prompt",
    ), done
