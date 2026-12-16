"""A tool call whose input the model wrapped once in {"arguments": {...}} is unwrapped, not refused (owner 2026-12-14)."""

import json

from assistant_check import _unwrapped, check

SPEC = {"type": "object", "additionalProperties": False, "properties": {"to": {"type": "string"}}, "required": ["to"]}
OFF = {"navigate": {"kind": "query", "spec": {"input": SPEC}}}
S = {"chat": [], "screen": {}}


def call(args):
    return {"tool_calls": [{"name": "navigate", "arguments": json.dumps(args)}]}


def test_wrapped_arguments_are_unwrapped():
    for k in ("arguments", "args", "input", "parameters"):
        calls, err = check(call({k: {"to": "/mixer"}}), OFF, S)
        assert err is None and calls[0]["args"] == {"to": "/mixer"}, (k, err)
    calls, err = check(call({"arguments": json.dumps({"to": "/mixer"})}), OFF, S)
    assert err is None and calls[0]["args"] == {"to": "/mixer"}


def test_a_real_field_or_bad_input_is_left_alone():
    own = {"type": "object", "properties": {"input": {"type": "object"}}}
    assert _unwrapped({"input": {"to": "x"}}, own) == {"input": {"to": "x"}}
    assert _unwrapped({"arguments": "not json"}, SPEC) == {"arguments": "not json"}
    assert _unwrapped({"to": "/mixer", "x": 1}, SPEC) == {"to": "/mixer", "x": 1}
    _, err = check(call({"arguments": {"to": 5}}), OFF, S)
    assert err and "navigate" in err
