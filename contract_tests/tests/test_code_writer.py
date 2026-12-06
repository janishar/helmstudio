"""Code shots: the writer (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer") end to end on the
fake stack: POST /code/shots holds the run while pipelines' writer (the Assistant's model on the fake OpenAI server,
scripted with `when`) works in code_service's real workspace (Cutline's starter, check, stills), then studio releases
it with its bundle to the fake echo-code render and it becomes a take with Take.code and its bundle. Stills first
waits, Fix runs a round and waits again, Render goes on; Stop while it waits cancels it; a model without tools fails
the shot; the Assistant makes one through make_code_shot (its card, then the Yes) and helm mcp through make_code_shot,
wait_run (back at the stills) and code_shot_go. Serial: it sets the Assistant and scripts the fake server. The code
container reaches the object store's S3 port only (through code-s3), never SeaweedFS's other APIs."""

import json
import uuid

import httpx
import pytest
from helpers import STUDIO, docker_exec, ok, take_of_run, wait_for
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
    token = writer_of(writer, call("check"), call("finish"))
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


def test_stills_first_waits_then_a_fix_round_then_render(api, writer):
    token = writer_of(writer, call("finish"), call("finish"))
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
    token = writer_of(writer, call("finish"))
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
    script(writer, call("finish"), who=token)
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
    token = writer_of(writer, call("finish"))
    tools = {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"code_styles", "make_code_shot", "code_shot_go"} <= tools
    styles = structured(mcp.tool("code_styles", {}))["styles"]
    assert [s["name"] for s in styles] == ["cutline"] and styles[0]["thumb_url"]
    assert httpx.get(styles[0]["thumb_url"], timeout=10).status_code == 200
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
