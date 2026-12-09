"""Model guides (API 1.71, contracts/README.md "Assistant: model guides"): every pack's assistant.md has a card and fits
the caps, every model.yaml recipe fits its workflow's node schemas (the canonical fixtures, so no runtime is needed),
the fake runner publishes its guide, and a bad recipe stops the runner."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml
from conftest import CONTRACTS

from core import pack, registry

PACKS = sorted(p for p in pack.PACKS.iterdir() if (p / "model.yaml").is_file())


def spec(d: Path) -> dict:
    return yaml.safe_load((d / "model.yaml").read_text())


@pytest.mark.parametrize("d", PACKS, ids=lambda d: d.name)
def test_every_pack_has_a_guide_with_a_card_within_the_caps(d):
    text = (d / "assistant.md").read_text()
    card = registry.card(text)
    assert card and len(card) <= registry.CARD_MAX and len(text) <= registry.GUIDE_MAX
    assert "## Card" not in card and "\n## " not in card


@pytest.mark.parametrize("d", [d for d in PACKS if d.name != "echo"], ids=lambda d: d.name)
def test_every_recipe_fits_its_workflow(d):
    s = spec(d)
    nodes = json.loads((CONTRACTS / f"fixtures/registry/{s['family']}.nodes.valid.json").read_text())
    schemas = {n["kind"]: n for n in nodes["nodes"]}
    workflows = {w["id"]: w for w in (json.loads(f.read_text()) for f in d.glob("workflows/*.json"))}
    assert s["recipes"] and len({r["name"] for r in s["recipes"]}) == len(s["recipes"])
    for r in s["recipes"]:
        assert registry.recipe_errors(r, workflows[r["workflow"]], schemas) == [], r["name"]


def test_the_fake_runner_publishes_its_guide_and_recipes():
    values, _, _ = registry.build("fake")
    (g,) = values["guides"]["guides"]
    assert g["family"] == "echo" and g["title"] == "Echo (fake)" and g["card"].startswith("Echo (fake) is")
    assert g["guide"] == (pack.PACKS / "echo/assistant.md").read_text()
    assert g["recipes"][0]["name"] == "quick"


def test_a_recipe_that_does_not_fit_stops_the_runner():
    loaded = [p for p, _ in pack.for_env("fake")]
    values, _, _ = registry.build("fake")
    workflows, schemas = values["workflows"]["workflows"], registry.node_schemas(values)
    echo = loaded[0]
    for bad, why in (({"echo.nope": 1}, "has no param nope"), ({"echo.steps": 999}, "steps"),
                     ({"ghost.steps": 1}, "no node ghost"), ({"echo.bypass": "yes"}, "not true or false")):  # fmt: skip
        echo.spec["recipes"] = [{"name": "bad", "title": "Bad", "workflow": "echo", "params": bad}]
        with pytest.raises(ValueError, match=why):
            registry.guides(loaded, workflows, schemas)
    echo.spec["recipes"] = [{"name": "bad", "title": "Bad", "workflow": "nowhere", "params": {"echo.steps": 1}}]
    with pytest.raises(ValueError, match="no workflow nowhere"):
        registry.guides(loaded, workflows, schemas)


def test_a_guide_without_a_card_or_too_long_stops_the_runner(tmp_path):
    p = pack.for_env("fake")[0][0]
    p.dir = tmp_path
    for text in (
        "# No card\n",
        "## Card\n" + "x" * 801,
        "## Card\nok\n" + "y" * registry.GUIDE_MAX,
    ):
        (tmp_path / "assistant.md").write_text(text)
        with pytest.raises(ValueError, match="## Card"):
            registry.guides([p], [], {})


def test_the_video_guides_carry_the_official_prompt_guides():
    """alpha.9 row 27 (owner, 2026-11-29: "replace our pack guide with MiniMax's official guides"; "same for ltx"):
    MiniMax H3's base-en.txt and ref-en.txt and LTX-2.5's prompt-guide.md ship as guide files, the runner publishes
    them, and each guide names its files and keeps only helmstudio's lines (no restated format)."""
    h3, ltx = pack.PACKS / "minimax_h3", pack.PACKS / "ltx"
    assert sorted(f.name for f in (h3 / "guide").iterdir()) == ["base-en.txt", "ref-en.txt"]
    assert (
        (h3 / "guide/base-en.txt").read_text().startswith("# Video Prompt Writing Guide (T2VA / I2VA / FL2VA / L2VA)")
    )
    assert (h3 / "guide/ref-en.txt").read_text().startswith("# Full-Reference Mode Rewrite Output Format Guide")
    assert (ltx / "guide/prompt-guide.md").read_text().startswith("# LTX-2.5 prompt guide (Lightricks, official)")
    text = (h3 / "assistant.md").read_text()
    for words in ("`base-en.txt`", "`ref-en.txt`", "read_model_guide `file`", "field names, section order, labels and timing exactly",
                  "ref-en 2.4", "{asset, part: voice}", "{block, part: turn, turn: N}", "under 2 s is padded",
                  "is a storyboard reference for [Shot N]", "A sheet is a subject reference, never a frame",
                  "panel 1 and the last panel are the frames"):  # fmt: skip
        assert words in text, words
    for gone in ("## Prompt style", "## Base prompt", "## References prompt", "<Audio 1>: reference -"):
        assert gone not in text, gone
    text = (ltx / "assistant.md").read_text()
    for words in ("`prompt-guide.md`", "read_model_guide `file`", "1024 tokens", "`encode.beats`",
                  "plain words to LTX", "No voice reference", "Film panels as timed keyframes",
                  "never a sheet: plain LTX has no reference mode"):  # fmt: skip
        assert words in text, words
    assert "## Prompt style" not in text
    for d in (h3, ltx):  # within the caps, so the runner publishes them
        assert registry.guide_files(SimpleNamespace(dir=d, name=d.name)).keys() == {
            f.name for f in (d / "guide").iterdir()
        }


def test_the_yue2_guide_names_its_tasks_and_sources():
    """plan 69: the guide covers the three workflows and the Assistant's score tools, tags its claims [maker] or
    [pack], and links the maker's docs (the official prompt guide, covers, editing)."""
    text = (pack.PACKS / "yue2/assistant.md").read_text()
    for words in ("`yue2`", "`yue2-cover`", "`yue2-score`", "`get_score`", "`render_score`", "[maker]", "[pack]",
                  "YuE/blob/main/docs/generation.md", "docs/covers.md", "docs/editing.md", "huggingface.co/m-a-p/YuE2-3B"):  # fmt: skip
        assert words in text, words
    assert [r["name"] for r in spec(pack.PACKS / "yue2")["recipes"]] == ["song", "instrumental", "fast"]


def test_guide_files_are_published_and_a_bad_one_stops_the_runner(tmp_path):
    values, _, _ = registry.build("fake")
    (g,) = values["guides"]["guides"]
    assert g["files"] == {"prompt-guide.txt": (pack.PACKS / "echo/guide/prompt-guide.txt").read_text()}
    assert "prompt-guide.txt" in g["guide"]
    p = pack.for_env("fake")[0][0]
    p.dir = tmp_path
    (tmp_path / "assistant.md").write_text("## Card\nok\n")
    assert registry.guides([p], [], {})[0].keys() == {"family", "title", "card", "guide", "recipes"}  # no folder
    (tmp_path / "guide").mkdir()
    for name, text in (("notes.pdf", "x"), ("a.md", ""), ("b.txt", "y" * (registry.FILE_MAX + 1))):
        (tmp_path / "guide" / name).write_text(text)
        with pytest.raises(ValueError, match="guide: at most"):
            registry.guides([p], [], {})
        (tmp_path / "guide" / name).unlink()
