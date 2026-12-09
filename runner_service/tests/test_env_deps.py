"""Every runner env carries the core's dependencies (alpha.13: resvg-py was missing from envs/mlx and envs/code, so
those runners stopped on start in the Mac app)."""

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def names(path):
    deps = tomllib.loads(path.read_text())["project"]["dependencies"]
    return {re.split(r"[<>=!~\[ ;]", d, maxsplit=1)[0].lower() for d in deps}


CHILD_ENVS = {"sheetsage"}  # a stage's child process (YuE2 Cover's SheetSage2), never a runner: no core


def test_envs_have_core_deps():
    core = names(ROOT / "pyproject.toml")
    for env in sorted(p for p in (ROOT / "envs").glob("*/pyproject.toml") if p.parent.name not in CHILD_ENVS):
        assert not core - names(env), f"{env.parent.name} lacks {core - names(env)}"
