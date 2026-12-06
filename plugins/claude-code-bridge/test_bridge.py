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


def ran(body):
    with mock.patch.object(subprocess, "run", return_value=mock.Mock(stdout=DONE, stderr="", returncode=0)) as run:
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
        with mock.patch.object(subprocess, "run", return_value=mock.Mock(stdout=out, stderr="", returncode=0)):
            u = bridge.complete({"messages": [{"role": "user", "content": "hi"}]})["usage"]
        self.assertEqual(u, {"prompt_tokens": 1000, "completion_tokens": 7, "total_tokens": 1007,
                             "prompt_tokens_details": {"cached_tokens": 900}})


class StepUsage(unittest.TestCase):
    """claude -p's result adds up every model step's input (a direct tool call or the JSON answer is one more step,
    the whole prompt again): the prompt and cache reads are the last step's; the output is every step's."""

    def test_the_last_steps_prompt_and_all_output(self):
        step = lambda read, made, out: {"type": "assistant", "message": {"content": [{"type": "text", "text": ""}],
            "usage": {"input_tokens": 2, "cache_read_input_tokens": read, "cache_creation_input_tokens": made,
                      "output_tokens": out}}}  # fmt: skip
        events = [step(62859, 61049, 4), step(62859, 61049, 4), step(123908, 515, 20),
                  {"type": "result", "subtype": "success", "result": "ok", "usage": {
                      "input_tokens": 4, "cache_read_input_tokens": 186767, "cache_creation_input_tokens": 61564,
                      "output_tokens": 972}}]
        stdout = "\n".join(map(json.dumps, events))
        with mock.patch.object(subprocess, "run", return_value=mock.Mock(stdout=stdout, stderr="", returncode=0)):
            u = bridge.complete({"messages": [{"role": "user", "content": "hi"}]})["usage"]
        self.assertEqual(u, {"prompt_tokens": 124425, "completion_tokens": 972, "total_tokens": 125397,
                             "prompt_tokens_details": {"cached_tokens": 123908}})


TOOLS = [{"type": "function", "function": {"name": "edit_board", "description": "d", "parameters": {
    "type": "object", "properties": {"board_id": {"type": "string"}, "base_revision": {"type": "integer"},
                                     "ops": {"type": "array"}}}}}]


def answered(events):
    stdout = "\n".join(map(json.dumps, events))
    with mock.patch.object(subprocess, "run", return_value=mock.Mock(stdout=stdout, stderr="", returncode=0)):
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
        with mock.patch.object(subprocess, "run", return_value=mock.Mock(stdout=stdout, stderr="", returncode=0)):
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

if __name__ == "__main__":
    unittest.main()
