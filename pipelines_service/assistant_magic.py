"""Magic's cards (API 1.87, contracts/README.md "Magic: the Assistant"; board MagicBoard frame 8): the card of a
Magic card tool's preview and its final reply's line, for assistant.py. Pure functions."""

import math

# API 1.87 (contracts/README.md "Magic: the Assistant"): studio answers these with a preview first; the card is built
# from it, and the Yes asks studio again with `confirmed` (run_blocks within the limit answers at once: no card)
MAGIC_CARDS = (
    "edit_board",
    "restore_board",
    "run_blocks",
    "make_views",
    "send_to_timeline",
    "design_voice",
    "save_voice",
    "revoice",  # API 1.122: a take's revoice run (the same card as a board's run)
    "upscale",  # API 1.124: a take's upscale run (plan: true answers without one)
    "make_code_shot",  # API 1.137: a code shot (plan: true answers without one)
    "edit_code_shot",  # plan 59 phase 4: a code shot edited or re-rendered (the same card)
    "edit_mix",  # API 1.148 (plan 64): a mix's change, the mix_edit card
    "restore_mix",
    "delete_mix",  # the delete card
)
# API 1.93: Magic runs that start without a card count under Auto mode's hourly caps; past them they ask once
# alpha.6: design_voice too (one voice design run)
MAGIC_RUNS = ("run_blocks", "make_views", "design_voice", "revoice", "upscale", "make_code_shot", "edit_code_shot")


# alpha.13 rows 12-21 (contracts/README.md "Assistant: Create tools"): studio answers these with a preview
# {title, rows, note?} only when there is something to ask (a cloned voice, a delete, a run); the card kind is the
# catalog's, its tag the card's (tools/actions.json); the Yes asks studio again with `confirmed`
# API 1.155 (plan 66): regenerate_part's generate card (the part, the mode, the route, the model, the time)
CREATE_CARDS = {"add_to_library": "library", "edit_library_item": "delete", "run_workflow": "generate",
                "delete_session": "delete", "delete_run": "delete", "save_workflow": "delete",
                "regenerate_part": "generate", "clear_caches": "delete",
                "manage_hosts": "delete"}  # fmt: skip  # API 1.173: only Remove asks
TAGS = {"library": "your right to use it", "delete": "can't be undone", "generate": "uses the GPU"}


def create_card(c: dict, p: dict) -> dict:
    """The card of a Create card tool's preview."""
    kind = CREATE_CARDS[c["name"]]
    card = {"id": c["id"], "state": "waiting", "kind": kind, "title": p["title"], "rows": p["rows"][:8],
            "tags": [TAGS[kind]]}  # fmt: skip
    if p.get("note"):
        card["note"] = _short(p["note"])
    return card


def create_done(c: dict, reply: dict) -> dict:
    """A Create card tool's reply (asked without a card, or after the Yes) as the turn keeps it."""
    line, name = {"id": c["id"], "undo": False}, c["name"]
    if "error" in reply:
        what = {"add_to_library": "add it", "edit_library_item": "change it", "run_workflow": "run",
                "delete_session": "delete the session", "delete_run": "delete the run",
                "save_workflow": "save the workflow", "regenerate_part": "regenerate",
                "clear_caches": "clear the caches", "manage_hosts": "change the machine"}[name]  # fmt: skip
        return {"status": "failed", "error": reply["error"],
                "line": line | {"status": "failed", "text": _short(f"Could not {what} · {reply['error']}")}}  # fmt: skip
    r = reply["result"]
    if "deleted" in r:
        text = {"edit_library_item": "Deleted it from the library", "delete_session": "Deleted the session",
                "delete_run": "Deleted the run", "save_workflow": "Deleted the workflow"}[name]  # fmt: skip
    elif name == "manage_hosts":  # API 1.173: add (HostCommand), rename (HostLabel), remove ({removed})
        text = (f"Removed {r['removed']}" if "removed" in r else "Machine added · command ready" if "command" in r
                else f"Renamed {r['host']}")  # fmt: skip
    elif name == "clear_caches":  # API 1.167: the runner clears in the background, then measures
        text = f"Clearing caches on {and_list(r.get('hosts') or ['the host'])}"
    elif name == "run_workflow":
        n = len(r.get("runs") or [r])
        text = f"Started {n} run{'s' * (n != 1)}"
    elif name == "regenerate_part":  # placed on the mix when its runs are done
        text = f"Regenerating · {secs_text((r.get('regen') or {}).get('estimate_s'))}"
    elif name == "save_workflow":
        text = f"Saved {r.get('title') or 'the workflow'}"
    else:
        text = f"{'Added' if name == 'add_to_library' else 'Changed'} {r.get('name') or 'it'}"
    return {"status": "done", "result": r, "line": line | {"status": "done", "text": _short(text)}}


def secs_text(seconds: float | None) -> str:
    """GPU time in the board's words: `about 40 s`, `about 6 min`, `no estimate yet`."""
    if seconds is None:
        return "no estimate yet"
    return f"about {math.ceil(seconds)} s" if seconds < 60 else f"about {round(seconds / 60)} min"


def and_list(xs: list[str]) -> str:
    return xs[0] if len(xs) < 2 else ", ".join(xs[:-1]) + " and " + xs[-1]


def _short(text: str, n: int = 300) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


def tokens_text(n: int) -> str:
    """`90k`, `1.2M`, `800` (the web's tokensText)."""
    if n >= 1_000_000:
        return f"{n / 1_000_000:.1f}".rstrip("0").rstrip(".") + "M"
    return f"{round(n / 1000)}k" if n >= 1000 else str(n)


def code_rows(plan: dict, blocks: list | None) -> list[dict]:
    """API 1.138 (plan 60, MagicCodeShots frame 5): a run_blocks card's Code shots beside the GPU time: how many and
    their writing time, their tokens (shown, never asked on) and how many wait for a writer; none without one."""
    code = [b for b in plan.get("blocks") or [] if b.get("code") and not b.get("reason")
            and (blocks is None or b["block"] in blocks)]  # fmt: skip
    if not code:
        return []
    write = sum(b["code"].get("write_s") or 0 for b in code)
    head = f"{len(code)} · write ≈ {secs_text(write).removeprefix('about ')}" if write else str(len(code))
    rows = [{"label": "Code", "value": head},
            {"label": "Tokens", "value": tokens_text(sum(b["code"].get("tokens") or 0 for b in code))}]  # fmt: skip
    if plan.get("writers_busy"):
        n = plan["writers_busy"]
        rows.append({"label": "Writers", "value": f"{n} wait{'s' * (n == 1)} for a writer"})
    return rows


_BUS_WORDS = {"gain_db": "level", "pan": "pan", "mute": "mute", "solo": "solo", "off": "off", "colour": "colour"}
_FX_WORDS = {"type": "type", "room": "room", "size": "size", "mix": "mix", "time_ms": "time", "note": "time",
             "feedback": "feedback", "ping_pong": "ping-pong", "rate_hz": "rate", "depth": "depth"}  # fmt: skip


def _db(v: float) -> str:
    return f"{v:g} dB".replace("-", "−")


def bus_rows(ops: list) -> list[dict]:
    """API 1.158 (plan 68): the mix_edit card's rows for bus ops (bus_add, bus_delete, bus, bus_move, route, send,
    eq bands), one row per kind, beside the Change line that names them."""
    rows: dict[str, list[str]] = {}

    def add(label: str, value: str):
        rows.setdefault(label, []).append(value)

    for o in ops:
        k, s = o.get("op"), o.get("set") or {}
        if k == "bus_add":
            b = o.get("bus") or {}
            add("New bus", b.get("name") or ("Group" if b.get("kind") == "group" else
                                             str((b.get("effect") or {}).get("type") or "reverb").capitalize()))  # fmt: skip
        elif k == "bus_delete":
            add("Remove bus", "1")
        elif k == "bus_move":
            add("Move bus", "1")
        elif k == "bus":
            if s.get("name"):
                add("Rename", s["name"])
            if s.get("effect"):
                add("Effect", ", ".join(dict.fromkeys(_FX_WORDS.get(f, f) for f in s["effect"])))
            if words := [w for f, w in _BUS_WORDS.items() if f in s]:
                add("Bus", ", ".join(words))
        elif k == "route":
            add("Route", f"{len(o.get('tracks') or [])} → {'Master' if o.get('to') is None else 'group'}")
        elif k == "send":
            parts = [_db(s["send_db"])] if "send_db" in s else []
            if "pre" in s:
                parts.append("pre" if s["pre"] else "post")
            if "on" in s:
                parts.append("on" if s["on"] else "off")
            add("Send", "off" if o.get("set") is None else " ".join(parts) or "on")
        elif k == "eq" and o.get("band"):
            add("EQ band", str(o["band"]))
    out = []
    for label, values in rows.items():
        counts = values if label not in ("Remove bus", "Move bus") else [str(len(values))]
        out.append({"label": label, "value": _short(" · ".join(counts), 120)})
    return out


def mix_card(c: dict, p: dict, base: dict) -> dict:
    """API 1.148 (plan 64, MixerBoard MX8): the Mixer's cards: a change or a restore (mix_edit), a delete."""
    a = c["args"]
    if c["name"] == "delete_mix":
        rows = [{"label": "Mix", "value": _short(p["name"])}, {"label": "Tracks", "value": str(p["tracks"])}]
        return base | {"kind": "delete", "title": "Delete this mix?", "rows": rows, "tags": ["can't be undone"]}
    if c["name"] == "restore_mix":
        to = p["to"]
        who = "Assistant" if to.get("via") == "assistant" else "studio" if to.get("by") == "studio" else "you"
        what = f"rev {to['revision']} · by {who}" + (f" · {to['ops_summary']}" if to.get("ops_summary") else "")
        return base | {"kind": "mix_edit", "title": f"Restore rev {to['revision']}?",
                       "rows": [{"label": "Revision", "value": _short(what)}],
                       "note": "Restore makes a new revision; nothing is lost.", "tags": ["changes the mix"],
                       "mix": {"mix_id": a["mix_id"], "base_revision": a["revision"], "to": to["revision"]}}  # fmt: skip
    rows = [{"label": "Change", "value": _short(p["summary"])}, *bus_rows(a["ops"])]
    card = base | {"kind": "mix_edit", "title": "Assistant's change", "rows": rows,
                   "tags": ["changes the mix"],
                   "mix": {"mix_id": a["mix_id"], "base_revision": a["base_revision"], "ops": a["ops"]}}  # fmt: skip
    if p.get("warnings"):
        card["note"] = _short("; ".join(p["warnings"]))
    return card


def magic_card(c: dict, p: dict) -> dict:
    """The card of a Magic card tool's preview, and the lines of what already started: {card, lines}."""
    a, base = c["args"], {"id": c["id"], "state": "waiting"}
    lines = []
    if c["name"] in ("edit_mix", "restore_mix", "delete_mix"):
        return {"card": mix_card(c, p, base), "lines": lines}
    # alpha.13 row 11: save_voice without a board keeps the clip only (the library card, the voice-rights Yes)
    if c["name"] == "save_voice" and not a.get("board_id"):
        card = base | {"kind": "library", "title": "Save the voice?", "rows": [{"label": "Voice", "value": _short(p["name"])}],
                       "note": "Keeps this take as the voice's clip. Yes means you have the right to use this voice.",
                       "tags": [TAGS["library"]]}  # fmt: skip
        return {"card": card, "lines": lines}
    # alpha.6: save_voice keeps the picked take as the voice's clip and sets the voice on the asset
    if c["name"] == "save_voice":
        card = base | {"kind": "board_edit", "title": "Save the voice?",
                       "rows": [{"label": "Voice", "value": _short(p["name"])},
                                {"label": "Change", "value": _short(p["summary"])}],
                       "note": "Keeps this take as the voice's clip. Yes means you have the right to use this voice.",
                       "tags": ["changes the board"],
                       "board": {"board_id": a["board_id"], "base_revision": a["revision"], "ops": p["ops"]}}  # fmt: skip
        return {"card": card, "lines": lines}
    if c["name"] == "edit_board":
        est = p.get("estimate") or {}
        rows = [{"label": "Change", "value": _short(p["summary"])}]
        if est.get("blocks"):
            run = secs_text(est.get("seconds")) + (f" · {est['host']}" if est.get("host") else "")
            rows.append({"label": "To run", "value": _short(run)})
        card = base | {
            "kind": "board_edit",
            "title": "Assistant's change",
            "rows": rows,
            "tags": ["changes the board"],
            "board": {
                "board_id": a["board_id"],
                "base_revision": a["base_revision"],
                "ops": a["ops"],
            },
        }
        if p.get("warnings"):
            card["note"] = _short("; ".join(p["warnings"]))
        return {"card": card, "lines": lines}
    if c["name"] == "restore_board":
        to = p["to"]
        who = "Assistant" if to.get("via") == "assistant" else "studio" if to.get("by") == "studio" else "you"
        what = f"rev {to['revision']} · by {who}" + (f" · {to['ops_summary']}" if to.get("ops_summary") else "")
        return {"card": base | {"kind": "board_edit", "title": f"Restore rev {to['revision']}?",
                                "rows": [{"label": "Revision", "value": _short(what)}],
                                "note": "Restore makes a new revision; nothing is lost.", "tags": ["changes the board"],
                                "board": {"board_id": a["board_id"], "base_revision": a["revision"],
                                          "to": to["revision"]}}, "lines": lines}  # fmt: skip
    if c["name"] in MAGIC_RUNS:
        plan, rest, frames, ran = p["plan"], p["rest"], p.get("frames") or [], None
        why = (f"Above your {plan['limit_minutes']:g} min limit." if rest.get("seconds") is not None
               else "It has no estimate yet.")  # fmt: skip
        if c["name"] == "revoice":  # API 1.122: the Yes is the clone tick for a voice from a take
            why = "Yes means you have the right to use these voices."
        if frames:
            names = and_list([f["name"] for f in frames])
            known = [f["seconds"] for f in frames if f.get("seconds") is not None]
            took = f" ({secs_text(sum(known)).removeprefix('about ')})" if len(known) == len(frames) else ""
            why += f" {names} ran on {'its' if len(frames) == 1 else 'their'} own{took}."
            lines.append(
                {
                    "id": c["id"],
                    "status": "done",  # started; each run reports on its own line as it ends
                    "undo": False,
                    "text": _short(f"Running {names}"),
                }
            )
            ran = f"{names} started without asking (storyboard frames never ask)"
        run = and_list(rest["names"]) + " · " + secs_text(rest.get("seconds")) + (
            f" · {rest['host']}" if rest.get("host") else "")  # fmt: skip
        verbs = {
            "make_views": "Make",
            "design_voice": "Hear",
            "revoice": "Revoice",
            "upscale": "Upscale",
            "make_code_shot": "Code shot",
            "edit_code_shot": "Code shot",
        }
        verb = verbs.get(c["name"], "Run")
        rows = [{"label": "Runs", "value": _short(run)}]
        if c["name"] == "run_blocks":
            rows += code_rows(plan, rest.get("blocks"))
        return {"card": base | {"kind": "magic_run", "title": _short(f"{verb} {rest['ask_text']}?", 120),
                                "rows": rows, "note": _short(why),
                                "tags": ["uses the GPU"]}, "lines": lines, "ran": ran}  # fmt: skip
    plan = p["plan"]  # send_to_timeline
    rows = [{"label": "Name", "value": _short(plan["name"])}]
    if plan.get("goes"):
        rows.append({"label": "Goes", "value": _short(f"{len(plan['goes'])} clips")})
    if plan.get("bakes"):
        rows.append(
            {
                "label": "Bakes",
                "value": _short(
                    f"{plan['bakes']} join{'s' * (plan['bakes'] != 1)} · {secs_text(plan.get('bake_seconds'))}"
                ),
            }
        )
    card = base | {
        "kind": "send",
        "title": "Send to Timeline?",
        "rows": rows,
        "tags": ["uses the machine"],
    }
    if plan.get("warnings"):
        card["note"] = _short("; ".join(plan["warnings"]))
    return {"card": card, "lines": lines}


def magic_done(c: dict, reply: dict) -> dict:
    """A Magic card tool's final reply as the turn keeps it: {status, result?, error?, line}."""
    line = {"id": c["id"], "undo": False}
    labels = {"edit_board": "Could not change the board", "restore_board": "Could not restore the board",
              "run_blocks": "Could not run", "make_views": "Could not make views",
              "send_to_timeline": "Could not send", "design_voice": "Could not design the voice",
              "save_voice": "Could not save the voice", "revoice": "Could not revoice",
              "upscale": "Could not upscale", "make_code_shot": "Could not make the code shot",
              "edit_code_shot": "Could not edit the code shot", "edit_mix": "Could not change the mix",
              "restore_mix": "Could not restore the mix", "delete_mix": "Could not delete the mix"}  # fmt: skip
    if "error" in reply:
        return {"status": "failed", "error": reply["error"],
                "line": line | {"status": "failed", "text": _short(f"{labels[c['name']]} · {reply['error']}")}}  # fmt: skip
    r = reply["result"]
    if c["name"] == "edit_board":
        text, status = f"Changed the board · {r['summary']}", "done"
    elif c["name"] == "edit_mix":
        text, status = f"Changed the mix · {r['summary']}", "done"
    elif c["name"] == "restore_mix":
        text, status = f"Restored rev {c['args']['to']} · now rev {r['revision']}", "done"
    elif c["name"] == "delete_mix":
        text, status = "Deleted the mix", "done"
    elif c["name"] == "save_voice":  # alpha.13 row 11: without a board, the voice's name
        text, status = f"Saved the voice · {r.get('summary') or r['name']}", "done"
    elif c["name"] == "restore_board":
        text, status = f"Restored rev {c['args']['to']} · now rev {r['revision']}", "done"
    elif c["name"] == "upscale" and "started" not in r:  # API 1.124: plan: true, nothing run
        text, status = f"Upscale plan · {r['model'].upper()} · {secs_text(r['seconds'])}", "done"
    elif c["name"] in ("make_code_shot", "edit_code_shot"):  # API 1.137: the held run, or with plan: true its RunPlan
        if "id" in r:
            text = (
                "Started a re-render"
                if (r.get("code") or {}).get("writer", 1) is None
                else "Started a code shot · writing"
            )
            status = "done"
        else:
            code = r.get("code") or {}
            text = (f"Code shot plan · {secs_text((code.get('write_s') or 0) + (code.get('render_s') or 0))} · "
                    f"{round((code.get('tokens') or 0) / 1000)}k tokens")  # fmt: skip
            status = "done"
    elif c["name"] in MAGIC_RUNS:
        if c.get("ran"):
            r = r | {"also": c["ran"]}
        n = len(r["started"])
        text = f"Started {n} run{'s' * (n != 1)}" + (f" · {len(r['skipped'])} skipped" if r.get("skipped") else "")
        # the start is done; each run reports on its own line ("Run done · 1 take") as it ends
        status = "done"
    else:
        send = r.get("send") or {}
        baking = send.get("status") == "baking"
        text = (
            r.get("summary")
            or f"{'Sending' if baking else 'Sent'} to Timeline · {send.get('name') or r['plan']['name']}"
        )
        status = "running" if baking else "done"
    return {"status": "done", "result": r, "line": line | {"status": status, "text": _short(text)}}
