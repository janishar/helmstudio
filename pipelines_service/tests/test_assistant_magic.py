"""run_blocks' card with Code shots (plan 60, API 1.138; MagicCodeShots frame 5): tokens and writing time beside the
GPU time, writers busy; the other cards unchanged."""

from assistant_magic import code_rows, create_card, create_done, magic_card, magic_done, tokens_text


def test_create_cards_and_lines():
    """alpha.13: a Create card tool's card is studio's preview with the catalog's kind and tag; its line says what
    was done; save_voice without a board asks the library card."""
    c = {"id": "t:1:1", "name": "run_workflow", "args": {"workflow_id": "echo"}}
    card = create_card(c, {"title": "Generate?", "rows": [{"label": "Runs", "value": "2"}]})
    assert card == {"id": "t:1:1", "state": "waiting", "kind": "generate", "title": "Generate?",
                    "rows": [{"label": "Runs", "value": "2"}], "tags": ["uses the GPU"]}  # fmt: skip
    assert create_done(c, {"result": {"runs": [{}, {}]}})["line"]["text"] == "Started 2 runs"
    assert create_done(c, {"result": {"id": "r"}})["line"]["text"] == "Started 1 run"
    lib = {"id": "t:1:2", "name": "edit_library_item", "args": {}}
    assert create_done(lib, {"result": {"deleted": "x"}})["line"]["text"] == "Deleted it from the library"
    assert create_done(lib, {"result": {"name": "Mara B"}})["line"]["text"] == "Changed Mara B"
    assert (
        create_done(lib, {"error": "not found", "code": "not_found"})["line"]["text"]
        == "Could not change it · not found"
    )
    rg = {"id": "t:1:4", "name": "regenerate_part", "args": {}}  # API 1.155: the generate card, then its line
    assert create_card(rg, {"title": "Regenerate?", "rows": []})["kind"] == "generate"
    assert create_done(rg, {"result": {"regen": {"estimate_s": 18}}})["line"]["text"] == "Regenerating · about 18 s"
    assert create_done(rg, {"error": "Range 3-90 s"})["line"]["text"] == "Could not regenerate · Range 3-90 s"
    sv = {"id": "t:1:3", "name": "save_voice", "args": {"take_id": "x"}}
    got = magic_card(sv, {"voice_id": "v", "name": "Nia"})["card"]
    assert got["kind"] == "library" and got["tags"] == ["your right to use it"] and "board" not in got
    assert magic_done(sv, {"result": {"voice_id": "v", "name": "Nia"}})["line"]["text"] == "Saved the voice · Nia"


CODE = {"write_s": 140, "render_s": 120, "tokens": 90000, "budget": 300000, "workers": 4, "peak_gb": 1, "fits": None}
PLAN = {
    "blocks": [
        {"block": "c1", "seconds": 260, "source": "style", "host": "mac", "reason": None, "code": CODE},
        {"block": "c2", "seconds": 260, "source": "style", "host": "mac", "reason": None, "code": CODE},
        {"block": "c3", "seconds": None, "source": "unknown", "host": None, "reason": "Pick a style"},
        {"block": "s1", "seconds": 300, "source": "yours", "host": "mac", "reason": None},
    ],
    "tokens": 180000,
    "writers_busy": 1,
    "limit_minutes": 5,
    "seconds": 820,
    "ask": True,
}


def test_code_rows_count_the_code_shots_it_runs():
    assert code_rows(PLAN, ["c1", "c2", "s1"]) == [
        {"label": "Code", "value": "2 · write ≈ 5 min"},
        {"label": "Tokens", "value": "180k"},
        {"label": "Writers", "value": "1 waits for a writer"},
    ]
    # only the blocks the card runs; a block that can't run is not counted
    assert code_rows(PLAN, ["c1", "c3"])[:2] == [
        {"label": "Code", "value": "1 · write ≈ 2 min"},
        {"label": "Tokens", "value": "90k"},
    ]
    assert code_rows(PLAN, ["s1"]) == []
    # a re-render writes nothing: no write time
    rerender = {"blocks": [{"block": "c1", "reason": None, "code": CODE | {"write_s": 0, "tokens": 0}}]}
    assert code_rows(rerender, None)[0] == {"label": "Code", "value": "1"}
    assert code_rows({"blocks": []}, None) == []


def test_tokens_text():
    assert [tokens_text(n) for n in (800, 90000, 1_200_000, 1_000_000)] == ["800", "90k", "1.2M", "1M"]


def test_the_run_blocks_card_adds_them_after_runs():
    c = {"id": "k1", "name": "run_blocks", "args": {"board_id": "b", "revision": 2}}
    rest = {
        "blocks": ["c1", "s1"],
        "names": ["Title", "Shot 1"],
        "seconds": 560,
        "host": "mac",
        "ask_text": "2 shots, about 9 min",
    }
    card = magic_card(c, {"plan": PLAN, "rest": rest, "frames": []})["card"]
    assert card["title"] == "Run 2 shots, about 9 min?"
    assert [r["label"] for r in card["rows"]] == ["Runs", "Code", "Tokens", "Writers"]
    # make_views has no code rows
    views = magic_card({**c, "name": "make_views"}, {"plan": PLAN, "rest": rest, "frames": []})["card"]
    assert [r["label"] for r in views["rows"]] == ["Runs"]


def test_the_mixer_cards():
    """API 1.148 (plan 64, MixerBoard MX8): edit_mix and restore_mix ask with mix_edit, delete_mix with delete."""
    from assistant_magic import magic_done

    mid = "aaaaaaaa-0000-4000-8000-000000000001"
    ops = [{"op": "track", "id": "t2", "set": {"gain_db": -4.5}}]
    c = {"id": "c1", "name": "edit_mix", "args": {"mix_id": mid, "base_revision": 3, "ops": ops}}
    card = magic_card(c, {"revision": 3, "diff": {}, "warnings": [], "summary": "Drums volume −1.5 → −4.5 dB"})["card"]
    assert card["kind"] == "mix_edit" and card["rows"] == [{"label": "Change", "value": "Drums volume −1.5 → −4.5 dB"}]
    assert card["mix"] == {"mix_id": mid, "base_revision": 3, "ops": ops} and "note" not in card
    done = magic_done(c, {"result": {"revision": 4, "summary": "Drums volume −1.5 → −4.5 dB"}})
    assert done["line"]["text"] == "Changed the mix · Drums volume −1.5 → −4.5 dB"
    r = {"id": "c2", "name": "restore_mix", "args": {"mix_id": mid, "revision": 4, "to": 2}}
    card = magic_card(r, {"revision": 4, "to": {"revision": 2, "by": "user", "via": "web", "ops_summary": "eq"}})[
        "card"
    ]
    assert card["kind"] == "mix_edit" and card["mix"] == {"mix_id": mid, "base_revision": 4, "to": 2}
    assert card["rows"][0]["value"] == "rev 2 · by you · eq"
    # plan 68: bus ops get a row per kind beside the Change line
    bus_ops = [
        {"op": "bus_add", "bus": {"kind": "fx", "effect": {"type": "chorus"}}},
        {"op": "bus_add", "bus": {"kind": "group"}},
        {"op": "bus", "id": "b1", "set": {"name": "Hall", "gain_db": -3, "effect": {"size": 120, "mix": 40}}},
        {"op": "route", "tracks": ["t1", "t2"], "to": "b2"},
        {"op": "route", "tracks": ["t3"], "to": None},
        {"op": "send", "from": "t1", "bus": "b1", "set": {"send_db": -12, "pre": True}},
        {"op": "send", "from": "t2", "bus": "b1", "set": None},
        {"op": "eq", "track": "b1", "band": 4, "band_set": {"q": 2, "slope": 48}},
        {"op": "bus_move", "id": "b1", "by": 1},
        {"op": "bus_delete", "id": "b3"},
        {"op": "bus_delete", "id": "b4"},
    ]
    b = {"id": "c4", "name": "edit_mix", "args": {"mix_id": mid, "base_revision": 3, "ops": bus_ops}}
    card = magic_card(b, {"revision": 3, "diff": {}, "warnings": [], "summary": "New FX bus Chorus (Chorus)"})["card"]
    assert [(r["label"], r["value"]) for r in card["rows"]] == [
        ("Change", "New FX bus Chorus (Chorus)"),
        ("New bus", "Chorus · Group"),
        ("Rename", "Hall"),
        ("Effect", "size, mix"),
        ("Bus", "level"),
        ("Route", "2 → group · 1 → Master"),
        ("Send", "−12 dB pre · off"),
        ("EQ band", "4"),
        ("Move bus", "1"),
        ("Remove bus", "2"),
    ]
    d = {"id": "c3", "name": "delete_mix", "args": {"mix_id": mid}}
    card = magic_card(d, {"name": "Hill theme mix", "tracks": 6, "duration_s": 192})["card"]
    assert card["kind"] == "delete" and card["tags"] == ["can't be undone"] and card["rows"][1]["value"] == "6"
    assert magic_done(d, {"error": "not found"})["line"]["text"] == "Could not delete the mix · not found"
