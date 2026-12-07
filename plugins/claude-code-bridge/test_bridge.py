"""The thinking level: reasoning_effort becomes claude -p --effort; an unknown one is 400. Stdlib only, nothing runs
claude:  python3 plugins/claude-code-bridge/test_bridge.py"""

import json
import os
import subprocess
import tempfile
import unittest
from unittest import mock

with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False) as f:
    f.write("BRIDGE_TOKEN=test-token\n")
os.environ["BRIDGE_ENV"] = f.name
import bridge  # noqa: E402

os.unlink(f.name)

DONE = json.dumps({"type": "result", "subtype": "success", "result": "ok", "usage": {}})


def claude(stdout, running=False):
    """A fake claude process printing `stdout`; `running`: it is still going when the bridge stops reading (kill)."""
    lines = iter(stdout.splitlines(keepends=True))
    proc = mock.Mock(stdout=lines, lines=lines, returncode=0)
    proc.poll.return_value = None if running else 0
    return mock.patch.object(subprocess, "Popen", return_value=proc)


def ran(body):
    with claude(DONE) as run:
        bridge.complete({"model": "claude-opus", "messages": [{"role": "user", "content": "hi"}]} | body)
    return run.call_args.args[0]


class Effort(unittest.TestCase):
    def test_each_level_is_passed(self):
        for level in ("low", "medium", "high"):
            cmd = ran({"reasoning_effort": level})
            self.assertEqual(cmd[cmd.index("--effort") + 1], level)

    def test_none_sent_means_the_clis_default(self):
        self.assertNotIn("--effort", ran({}))

    def test_an_unknown_level_is_400(self):
        with self.assertRaises(bridge.Fail) as e:
            ran({"reasoning_effort": "extreme"})
        self.assertEqual(e.exception.code, 400)


class Usage(unittest.TestCase):
    def test_cache_reads_are_reported_as_cached_tokens(self):
        out = json.dumps({"type": "result", "subtype": "success", "result": "ok", "usage": {
            "input_tokens": 5, "cache_read_input_tokens": 900, "cache_creation_input_tokens": 95, "output_tokens": 7}})
        with claude(out):
            u = bridge.complete({"messages": [{"role": "user", "content": "hi"}]})["usage"]
        self.assertEqual(u, {"prompt_tokens": 1000, "completion_tokens": 7, "total_tokens": 1007,
                             "prompt_tokens_details": {"cached_tokens": 900}})


class StepUsage(unittest.TestCase):
    """Every model step sends the whole prompt again (a direct tool call or the JSON answer is one more step): the
    prompt, cache reads and writes are every step's, each message once (the CLI prints one assistant event a block),
    so a two-step run's first write is not dropped and the cache rate is not overstated; the output is every step's.
    usage.prompt_tokens stays one prompt (the context: pipelines folds at 90% of the window on it)."""

    def test_every_steps_prompt_and_all_output(self):
        step = lambda mid, read, made, out: {"type": "assistant", "message": {"id": mid, "content": [
            {"type": "text", "text": ""}], "usage": {"input_tokens": 2, "cache_read_input_tokens": read,
                                                     "cache_creation_input_tokens": made, "output_tokens": out}}}  # fmt: skip
        events = [step("m1", 62859, 61049, 4), step("m1", 62859, 61049, 4), step("m2", 123908, 515, 20),
                  {"type": "result", "subtype": "success", "result": "ok", "usage": {
                      "input_tokens": 4, "cache_read_input_tokens": 186767, "cache_creation_input_tokens": 61564,
                      "output_tokens": 972}}]
        stdout = "\n".join(map(json.dumps, events))
        with claude(stdout):
            u = bridge.complete({"messages": [{"role": "user", "content": "hi"}]})["usage"]
        # one prompt (the largest step's: the fold point reads it), its hits at the run's rate (186767 / 248335)
        self.assertEqual(u, {"prompt_tokens": 124425, "completion_tokens": 972, "total_tokens": 125397,
                             "prompt_tokens_details": {"cached_tokens": 93577}})


class CompactTools(unittest.TestCase):
    def test_tool_schemas_are_compact_json(self):
        system = bridge.build({"messages": [{"role": "user", "content": "hi"}], "tools": TOOLS})[0]
        self.assertIn(json.dumps([t["function"] for t in TOOLS], separators=(",", ":")), system)


TOOLS = [{"type": "function", "function": {"name": "edit_board", "description": "d", "parameters": {
    "type": "object", "properties": {"board_id": {"type": "string"}, "base_revision": {"type": "integer"},
                                     "ops": {"type": "array"}}}}}]


def answered(events):
    stdout = "\n".join(map(json.dumps, events))
    with claude(stdout):
        return bridge.complete({"messages": [{"role": "user", "content": "hi"}], "tools": TOOLS})["choices"][0]


class DirectCall(unittest.TestCase):
    """claude -p's model sometimes calls a caller's tool directly; claude says "No such tool available" and the model
    then answers that the tool is missing (dev, 2026-12-01: "`edit_board` isn't available to me")."""

    def events(self, structured):
        return [{"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "edit_board", "input": {
                    "board_id": "b1", "base_revision": "43", "ops": '[{"op": "add"}]'}}]}},
                {"type": "user", "message": {"content": [{"type": "tool_result", "content": "No such tool available"}]}},
                {"type": "result", "subtype": "success", "result": "", "usage": {}, "structured_output": structured}]

    def test_the_direct_call_becomes_the_tool_call(self):
        got = answered(self.events({"text": "`edit_board` isn't available to me", "tool_calls": []}))
        self.assertEqual(got["finish_reason"], "tool_calls")
        self.assertIsNone(got["message"]["content"])
        f = got["message"]["tool_calls"][0]["function"]
        self.assertEqual((f["name"], json.loads(f["arguments"])),
                         ("edit_board", {"board_id": "b1", "base_revision": 43, "ops": [{"op": "add"}]}))

    def test_the_direct_call_wins_over_the_json_retry(self):
        # dev, 2026-12-07 (Brushtale, 15 s): the whole page written directly, then the JSON answer's write_file a stub;
        # the stub won twice and the shot spent its budget ("Token budget spent", 258K)
        page = {"path": "brushtale.js", "text": "// the whole page\n" * 500}
        stub = {"path": "brushtale.js", "text": "// placeholder: replaced in next call\n"}
        tools = [{"type": "function", "function": {"name": "write_file", "description": "d", "parameters": {
            "type": "object", "properties": {"path": {"type": "string"}, "text": {"type": "string"}}}}}]
        events = [{"type": "assistant", "message": {"id": "m0", "content": [  # not a caller's tool: skipped
                      {"type": "tool_use", "name": "Write", "input": stub}]}},
                  {"type": "assistant", "message": {"id": "m1", "content": [
                      {"type": "tool_use", "name": "write_file", "input": page}]}},
                  {"type": "user", "message": {"content": [{"type": "tool_result", "content": "No such tool available"}]}},
                  {"type": "assistant", "message": {"id": "m2", "content": [
                      {"type": "tool_use", "name": "write_file", "input": stub}]}},
                  {"type": "result", "subtype": "success", "result": "", "usage": {},
                   "structured_output": {"text": "next call writes it", "tool_calls": [
                       {"name": "write_file", "arguments": stub}]}}]
        stdout = "\n".join(map(json.dumps, events))
        with claude(stdout):
            got = bridge.complete({"messages": [{"role": "user", "content": "hi"}], "tools": tools})["choices"][0]
        self.assertIsNone(got["message"]["content"])
        self.assertEqual([json.loads(c["function"]["arguments"]) for c in got["message"]["tool_calls"]], [page])

    def test_its_json_tool_calls_count_without_a_direct_call(self):
        events = self.events({"text": "ok", "tool_calls": [
            {"name": "edit_board", "arguments": {"board_id": "b2", "base_revision": 1, "ops": []}}]})[2:]
        got = answered(events)
        self.assertEqual(got["message"]["content"], "ok")
        self.assertEqual([json.loads(c["function"]["arguments"])["board_id"] for c in got["message"]["tool_calls"]],
                         ["b2"])


def stream(mid, out_tokens, *blocks):
    """One model step as claude -p --include-partial-messages prints it: the API's stream events around the CLI's own
    assistant event per block (the CLI's, from the dev capture 2026-12-07, carry message_start's tiny output count)."""
    usage = {"input_tokens": 2, "cache_read_input_tokens": 5451, "cache_creation_input_tokens": 13951, "output_tokens": 8}
    ev = lambda e: {"type": "stream_event", "event": e}
    out = [ev({"type": "message_start", "message": {"id": mid, "usage": usage}})]
    for i, b in enumerate(blocks):
        out += [ev({"type": "content_block_start", "index": i, "content_block": {**b, "input": {}}}),
                ev({"type": "content_block_delta", "index": i}), ev({"type": "content_block_stop", "index": i}),
                {"type": "assistant", "message": {"id": mid, "content": [b], "usage": usage}}]
    if out_tokens is not None:
        out.append(ev({"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": out_tokens}}))
    return out + [ev({"type": "message_stop"})]


RUN = [{"type": "function", "function": {"name": n, "description": "d", "parameters": {
    "type": "object", "properties": {"code": {"type": "string"}}}}} for n in ("run", "stills")]
REFUSED = {"type": "user", "message": {"content": [{"type": "tool_result", "content": "No such tool available"}]}}
PAGE = {"type": "tool_use", "name": "StructuredOutput", "input": {"text": "", "tool_calls": [
    {"name": "run", "arguments": {"code": "// the whole page\n" * 800}}]}}


def cut_run(events, tools=RUN):
    with claude("\n".join(map(json.dumps, events)), running=True) as p:
        got = bridge.complete({"messages": [{"role": "user", "content": "hi"}], "tools": tools})
    return got, p


class Cut(unittest.TestCase):
    """The first direct call of a caller's tool is the answer (complete()): claude -p stops there, so the CLI's retry
    after "No such tool available" (the same call as JSON: a whole page, dev 2026-12-07 run3-6, 11665 tokens) is never
    generated or paid."""

    def test_stops_at_the_direct_calls_message_end(self):
        call = {"type": "tool_use", "name": "run", "input": {"code": "draw()"}}
        events = [{"type": "system", "subtype": "init"},
                  *stream("m1", 2831, {"type": "thinking", "thinking": ""}, call), REFUSED,
                  *stream("m2", 17, call), REFUSED, *stream("m3", 8800, PAGE),
                  {"type": "result", "subtype": "success", "result": "", "usage": {"output_tokens": 11665}}]
        got, p = cut_run(events)
        self.assertIn("--include-partial-messages", p.call_args.args[0])
        p.return_value.kill.assert_called_once()
        self.assertEqual(json.loads(next(p.return_value.lines))["type"], "user")  # the line after m1's end was never read
        msg = got["choices"][0]["message"]
        self.assertEqual([(c["function"]["name"], json.loads(c["function"]["arguments"])) for c in msg["tool_calls"]],
                         [("run", {"code": "draw()"})])
        self.assertEqual(got["usage"]["completion_tokens"], 2831)  # the step's message_delta count
        self.assertEqual(got["usage"]["prompt_tokens"], 2 + 5451 + 13951)

    def test_waits_for_every_block_of_the_message(self):
        # run then stills in one message (dev capture run3-5); the CLI's second assistant event comes after message_stop
        a, b = ({"type": "tool_use", "name": n, "input": {"code": n}} for n in ("run", "stills"))
        events = stream("m1", 40, a, b)
        events.append(events.pop(-3))  # message_stop before stills' assistant event
        got, p = cut_run([*events, REFUSED, *stream("m2", 900, PAGE)])
        self.assertEqual([c["function"]["name"] for c in got["choices"][0]["message"]["tool_calls"]], ["run", "stills"])
        self.assertEqual(json.loads(next(p.return_value.lines))["type"], "user")

    def test_no_count_in_the_stream_is_estimated(self):
        call = {"type": "tool_use", "name": "run", "input": {"code": "x" * 400}}
        got, _ = cut_run([*stream("m1", None, call), REFUSED, *stream("m2", 900, PAGE)])
        self.assertEqual(got["usage"]["completion_tokens"], len(json.dumps(call["input"])) // 4)

    def test_without_a_direct_call_it_runs_to_the_result(self):
        done = {"type": "result", "subtype": "success", "result": "", "usage": {"output_tokens": 50},
                "structured_output": {"text": "ok", "tool_calls": [{"name": "run", "arguments": {"code": "y"}}]}}
        so = {"type": "tool_use", "name": "StructuredOutput", "input": done["structured_output"]}
        with claude("\n".join(map(json.dumps, [*stream("m1", 50, so), done]))) as p:
            got = bridge.complete({"messages": [{"role": "user", "content": "hi"}], "tools": RUN})
        p.return_value.kill.assert_not_called()
        self.assertEqual(got["usage"]["completion_tokens"], 50)
        self.assertEqual(got["choices"][0]["message"]["content"], "ok")


if __name__ == "__main__":
    unittest.main()
