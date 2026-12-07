"""Personal OpenAI-compatible bridge to the logged-in `claude -p` (subscription). Personal use only, never deploy.

POST /v1/chat/completions, GET /v1/models. Bearer token BRIDGE_TOKEN from $BRIDGE_ENV
(default ~/.helm/claude-code-bridge.env: outside plugins/, which the studio mounts). Stdlib only.
"""

import hmac
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ENV_FILE = Path(os.environ.get("BRIDGE_ENV") or "~/.helm/claude-code-bridge.env").expanduser()
ENV = dict(l.split("=", 1) for l in ENV_FILE.read_text().split() if "=" in l)
TOKEN = ENV["BRIDGE_TOKEN"]
HOST, PORT = ENV.get("BRIDGE_HOST", "127.0.0.1"), int(ENV.get("BRIDGE_PORT", "8420"))
TIMEOUT = int(ENV.get("BRIDGE_TIMEOUT", "180"))
MODELS = {"claude-sonnet": "sonnet", "claude-opus": "opus", "claude-haiku": "haiku"}
# empty cwd: no project CLAUDE.md; never in plugins/ (the app's copy is read-only), never a shared /tmp path
WORK = Path(os.environ.get("HELM_HOME") or Path.home() / ".helm") / "run" / "claude-bridge-work"
# every env var that would switch the CLI off the subscription login
DROP = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "AWS_BEARER_TOKEN_BEDROCK")
# quiet start (as Hermes' subscription plugin does): skips update, telemetry and other network checks, ~4.4 s -> ~1.4 s
QUIET = {"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "DISABLE_TELEMETRY": "1", "DISABLE_ERROR_REPORTING": "1",
         "DISABLE_AUTOUPDATER": "1", "DISABLE_FEEDBACK_COMMAND": "1", "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1",
         "CLAUDE_CODE_DISABLE_CLAUDE_MDS": "1", "CLAUDE_CODE_DISABLE_TERMINAL_TITLE": "1"}
SLOTS = threading.BoundedSemaphore(int(ENV.get("BRIDGE_MAX_CONCURRENT", "4")))  # ~250 MB per claude process
LOCKDOWN = ["--safe-mode", "--tools", "", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
            "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
            "--permission-prompts", "none", "--output-format", "stream-json", "--verbose"]


class Fail(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


IMAGE_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif")
MAX_IMAGES, MAX_IMAGE_B64 = 8, 7_000_000  # about 5 MB each, as the Messages API takes


def images_of(content) -> list[dict]:
    """OpenAI image parts (data: URLs only, never fetched) -> Claude image blocks."""
    out = []
    for part in content if isinstance(content, list) else []:
        url = ((part or {}).get("image_url") or {}).get("url", "") if isinstance(part, dict) else ""
        if part.get("type") != "image_url" or not url.startswith("data:") or ";base64," not in url:
            continue
        head, data = url[5:].split(";base64,", 1)
        if head not in IMAGE_TYPES or len(data) > MAX_IMAGE_B64:
            raise Fail(400, f"an image must be {', '.join(IMAGE_TYPES)} as a base64 data URL, at most 5 MB")
        out.append({"type": "image", "source": {"type": "base64", "media_type": head, "data": data}})
    return out


def text_of(content):
    if isinstance(content, list):
        return "\n".join(p.get("text", "") for p in content if isinstance(p, dict))
    return content or ""


def build(body):
    """OpenAI body -> (system, prompt, schema or None, tool names, the user's images)."""
    system, turns, images = [], [], []
    for m in body.get("messages") or []:
        role, txt = m.get("role"), text_of(m.get("content"))
        if role == "user":
            images += images_of(m.get("content"))
        if role in ("system", "developer"):
            system.append(txt)
        elif role == "tool":
            turns.append(f"[tool result {m.get('tool_call_id', '')}]\n{txt}")
        elif role == "assistant":
            calls = [f"[tool call {c.get('id')}] {c['function']['name']}({c['function'].get('arguments', '')})"
                     for c in m.get("tool_calls") or []]
            turns.append("[assistant]\n" + "\n".join([txt] + calls).strip())
        else:
            turns.append(f"[user]\n{txt}" if len(body["messages"]) > 2 else txt)
    schema, names = None, []
    tools = [t["function"] for t in body.get("tools") or [] if t.get("type") == "function"]
    if tools and body.get("tool_choice") != "none":
        names = [t["name"] for t in tools]
        system.append(
            "# How to use tools here\n"
            "The tools below are run by the caller, not by you: they are NOT in your own tool list, and calling one "
            "directly fails with \"No such tool available\". Never call them directly. To use one, put it in the "
            "`tool_calls` field of your JSON answer; the caller runs it and sends you the result in the next "
            "message. That is how every tool in this conversation works, and it always works.\n\n"
            "Tools (name, description, JSON schema of the arguments):\n" + json.dumps(tools, separators=(",", ":"))
            + "\n\nAnswer as JSON: `text` is your reply to the user (may be empty when you call tools); "
            "`tool_calls` lists the tools to call now, each with its `name` and `arguments` object "
            "matching that tool's schema. Leave `tool_calls` empty when no tool is needed.")
        schema = {"type": "object", "required": ["text", "tool_calls"], "additionalProperties": False,
                  "properties": {"text": {"type": "string"}, "tool_calls": {"type": "array", "items": {
                      "type": "object", "required": ["name", "arguments"], "additionalProperties": False,
                      "properties": {"name": {"type": "string", "enum": names}, "arguments": {"type": "object"}}}}}}
    else:
        rf = body.get("response_format") or {}
        if rf.get("type") == "json_schema":
            schema = (rf.get("json_schema") or {}).get("schema") or {"type": "object"}
        elif rf.get("type") == "json_object":
            schema = {"type": "object"}
    # always a system prompt: without one the CLI uses its own long coding-agent prompt
    if len(images) > MAX_IMAGES:
        raise Fail(400, f"at most {MAX_IMAGES} images per request")
    return "\n\n".join(system) or "You are a helpful assistant.", "\n\n".join(turns), schema, names, images


# claude -p --effort's levels; the studio's thinking rule (presets.json claude-code-bridge) sends low, medium or high
EFFORTS = ("low", "medium", "high", "xhigh", "max")


def effort(body):
    """The thinking level: OpenAI-style `reasoning_effort`, absent = the CLI's own default; anything else is 400."""
    level = body.get("reasoning_effort")
    if level is not None and level not in EFFORTS:
        raise Fail(400, f"reasoning_effort must be one of {', '.join(EFFORTS)}")
    return level


def read(lines, names):
    """stream-json lines -> (events without the partial-message deltas, output tokens per message id, cut). With the
    caller's tools, cut is True at the end of the first message that called one directly: that call is the answer
    (complete()), and the step after it is only the CLI's "No such tool available" retry, the same call again as JSON
    (a whole page paid twice). A message's end is its message_stop with every tool_use block it started already out."""
    events, made, cur = [], {}, None
    for line in lines:
        if not line.strip():
            continue
        d = json.loads(line)
        if d.get("type") != "stream_event":
            events.append(d)
        else:  # --include-partial-messages: the API's own stream events
            e = d.get("event") or {}
            if e.get("type") == "message_start":
                cur = {"id": e["message"]["id"], "tools": [], "done": False}
            elif cur and e.get("type") == "content_block_start" and e["content_block"].get("type") == "tool_use":
                cur["tools"].append(e["content_block"].get("name"))
            elif cur and e.get("type") == "message_delta":  # the message's real output count, so far
                made[cur["id"]] = (e.get("usage") or {}).get("output_tokens")
            elif cur and e.get("type") == "message_stop":
                cur["done"] = True
        if cur and cur["done"] and set(cur["tools"]) & set(names):
            out = [c for a in events if a.get("type") == "assistant" and a["message"].get("id") == cur["id"]
                   for c in a["message"]["content"] if c.get("type") == "tool_use"]
            if len(out) >= len(cur["tools"]):
                return events, made, True
    return events, made, False


def run_claude(model, system, prompt, schema, level=None, images=(), names=()):
    cmd = ["claude", "-p", *LOCKDOWN, "--model", model]
    if names:  # message ends and output counts, to stop at a direct call of the caller's tool (read())
        cmd += ["--include-partial-messages"]
    if images:  # pictures go in as one structured user message (stream-json in)
        cmd += ["--input-format", "stream-json"]
        prompt = json.dumps({"type": "user", "message": {"role": "user", "content": [
            {"type": "text", "text": prompt}, *images]}}) + "\n"
    if level:
        cmd += ["--effort", level]
    cmd += ["--system-prompt", system]
    if schema is not None:
        cmd += ["--json-schema", json.dumps(schema)]
    env = {k: v for k, v in os.environ.items() if k not in DROP} | QUIET
    late, cut = [], False
    # stdin and stderr are files, stdout is read as it comes: no pipe can fill up and stall either side
    with tempfile.TemporaryFile("w+", encoding="utf-8") as stdin, tempfile.TemporaryFile("w+", encoding="utf-8") as err:
        stdin.write(prompt)
        stdin.seek(0)
        with SLOTS:  # over the cap: wait in arrival order (inside the request's own timeout)
            p = subprocess.Popen(cmd, stdin=stdin, stdout=subprocess.PIPE, stderr=err, encoding="utf-8", cwd=WORK,
                                 env=env)
            timer = threading.Timer(TIMEOUT, lambda: (late.append(1), p.kill()))
            timer.start()
            try:
                events, made, cut = read(p.stdout, names)
            except (ValueError, KeyError, TypeError, AttributeError):
                events = None
            finally:
                timer.cancel()
                if p.poll() is None:
                    p.kill()  # cut: the JSON retry is never generated
                p.wait()
        if late:
            raise Fail(504, f"claude did not answer in {TIMEOUT} s")
        err.seek(0)
        stderr = err.read()
    try:  # stream-json out (always): the last result event, and the tools the model called on its own
        if cut:  # no result event: the steps' own counts (message_delta's); a step without one is estimated below
            out = {"subtype": "success", "result": "", "cut": True, "usage": {"output_tokens": sum(
                made.get(i) or estimate(events, i) for i in dict.fromkeys(
                    d["message"].get("id") for d in events if d.get("type") == "assistant"))}}
        else:
            out = [d for d in events if d.get("type") == "result"][-1]
        # every model step sends the whole prompt again (a direct tool call or the JSON answer is one more step), so
        # the prompt, cache reads and writes are every step's, each message counted once (one assistant event a block)
        steps = {d["message"].get("id"): d["message"]["usage"] for d in events
                 if d.get("type") == "assistant" and d["message"].get("usage")}
        out["prompt_usage"] = {k: sum(s.get(k) or 0 for s in steps.values()) for k in IN_KEYS} if steps else None
        # the context the model holds: the largest step's prompt (the fold point and the chip read prompt_tokens)
        out["context"] = max((sum(s.get(k) or 0 for k in IN_KEYS) for s in steps.values()), default=None)
        out["native"] = [(d["message"].get("id"), c) for d in events if d.get("type") == "assistant"
                         for c in d["message"]["content"]
                         if c.get("type") == "tool_use" and c.get("name") != "StructuredOutput"]
    except (ValueError, IndexError, KeyError, TypeError):
        msg = (stderr or "").strip()[-500:] or f"claude exited {p.returncode}"
        raise Fail(503, msg)
    if out.get("is_error") or out.get("subtype") != "success":
        raise Fail(503, str(out.get("result") or out.get("subtype") or "claude failed")[:500])
    return out


IN_KEYS = ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")


def estimate(events, mid):
    """A step's output tokens when the CLI sent no message_delta count for it: about 4 characters a token of what it
    wrote (text and tool inputs; hidden thinking is not in the events, so this can be under)."""
    return sum(len(c.get("text") or c.get("thinking") or json.dumps(c.get("input") or "")) for d in events
               if d.get("type") == "assistant" and d["message"].get("id") == mid for c in d["message"]["content"]) // 4


def native_calls(native, body):
    """The caller's tools the model called directly instead of in `tool_calls` (claude -p rejects them): its call, as
    the caller's. A direct call has no schema, so a value it sent as JSON text is parsed back where the schema's
    property is not a string; the caller checks the arguments as always."""
    props = {t["function"]["name"]: (t["function"].get("parameters") or {}).get("properties") or {}
             for t in body.get("tools") or [] if t.get("type") == "function"}
    # (message id, tool_use) pairs; only the first message that called a caller's tool counts: a later one is a retry
    # after "No such tool available" (a call to an unknown name, e.g. the CLI's own Write, is skipped first)
    native = [(i, c) for i, c in native if c.get("name") in props and isinstance(c.get("input"), dict)]
    out = []
    for i, c in native:
        if i != native[0][0]:
            continue
        args = {}
        for k, v in c["input"].items():
            if isinstance(v, str) and (props[c["name"]].get(k) or {}).get("type") != "string":
                try:
                    v = json.loads(v)
                except ValueError:
                    pass
            args[k] = v
        if {"name": c["name"], "arguments": args} not in out:
            out.append({"name": c["name"], "arguments": args})
    return out


def complete(body):
    model = body.get("model") or "claude-sonnet"
    level = effort(body)
    system, prompt, schema, names, images = build(body)
    if not prompt.strip():
        raise Fail(400, "no user message")
    t = time.monotonic()
    out = run_claude(MODELS.get(model, model), system, prompt, schema, level, images, names)
    u = out.get("usage") or {}
    pu = out.get("prompt_usage") or u  # every step's prompt, cache reads and writes; output: every step's
    tin = sum(pu.get(k) or 0 for k in IN_KEYS)
    tout, hit = u.get("output_tokens", 0), pu.get("cache_read_input_tokens") or 0
    # usage is one prompt (pipelines folds on it, the chip shows it), its hits at every step's cache rate
    ctx = out.get("context") or tin
    print(f"{time.strftime('%H:%M:%S')} {model} {time.monotonic() - t:.1f}s in={tin} cache_read={hit} "
          f"cache_write={pu.get('cache_creation_input_tokens') or 0} out={tout} cost_usd={out.get('total_cost_usd')}{' cut' if out.get('cut') else ''}", flush=True)
    msg = {"role": "assistant", "content": out.get("result") or ""}
    finish = "stop"
    so = out.get("structured_output")
    if names:
        so = so or {}
        # a caller's tool it called directly is its answer: claude says "No such tool available" and the JSON answer
        # after it is a retry that may say the tool is missing or stub what it just wrote (dev, 2026-12-07: a whole
        # page written directly, then write_file "// placeholder: replaced in next call" in the JSON, twice)
        wanted = native_calls(out.get("native") or [], body)
        msg["content"] = None if wanted else so.get("text") or None
        wanted = wanted or [c for c in so.get("tool_calls") or [] if c.get("name") in names]
        calls = [{"id": "call_" + uuid.uuid4().hex[:24], "type": "function",
                  "function": {"name": c["name"], "arguments": json.dumps(c.get("arguments") or {})}}
                 for c in wanted]
        if calls:
            msg["tool_calls"], finish = calls, "tool_calls"
    elif schema is not None:
        msg["content"] = json.dumps(so) if so is not None else msg["content"]
    return {"id": "chatcmpl-" + uuid.uuid4().hex, "object": "chat.completion", "created": int(time.time()),
            "model": model, "choices": [{"index": 0, "message": msg, "finish_reason": finish}],
            "usage": {"prompt_tokens": ctx, "completion_tokens": tout, "total_tokens": ctx + tout,
                      "prompt_tokens_details": {"cached_tokens": round(ctx * hit / tin) if tin else 0}}}


class Handler(BaseHTTPRequestHandler):
    def send(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authed(self):
        got = self.headers.get("Authorization", "")
        if hmac.compare_digest(got.encode(), f"Bearer {TOKEN}".encode()):
            return True
        self.send(401, {"error": {"message": "bad or missing bearer token", "type": "auth"}, "detail": "unauthorized"})
        return False

    def do_GET(self):
        if self.path.rstrip("/") == "/health":  # the studio's Plugins status: no key, nothing about the plan
            return self.send(200, {"ok": True})
        if not self.authed():
            return
        if self.path.rstrip("/") == "/v1/models":
            return self.send(200, {"object": "list", "data": [
                {"id": m, "object": "model", "created": 0, "owned_by": "claude-cli"} for m in MODELS]})
        self.send(404, {"detail": "not found"})

    def do_POST(self):
        if not self.authed():
            return
        if self.path.rstrip("/") != "/v1/chat/completions":
            return self.send(404, {"detail": "not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            if body.get("stream"):
                raise Fail(400, "streaming is not supported")
            self.send(200, complete(body))
        except Fail as e:
            print(f"{time.strftime('%H:%M:%S')} error {e.code}: {e}", flush=True)
            self.send(e.code, {"error": {"message": str(e), "type": "bridge", "code": e.code}, "detail": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            self.send(400, {"error": {"message": f"bad request: {e}", "type": "bridge"}, "detail": "bad request"})

    def log_message(self, fmt, *args):  # request lines only, never headers
        sys.stderr.write(f"{self.address_string()} {fmt % args}\n")


if __name__ == "__main__":
    WORK.mkdir(parents=True, exist_ok=True, mode=0o700)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"claude bridge on http://{HOST}:{PORT}/v1 (personal use only)", flush=True)
    server.serve_forever()
