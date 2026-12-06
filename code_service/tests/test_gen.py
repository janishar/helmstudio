"""gen/ holds exact copies of the contract schemas it checks against (make gen)."""

from pathlib import Path

HERE = Path(__file__).parent.parent
CONTRACTS = HERE.parent / "contracts"


def test_gen_is_the_contracts():
    for p in (HERE / "gen").rglob("*.json"):
        assert p.read_bytes() == (CONTRACTS / p.relative_to(HERE / "gen")).read_bytes(), f"make gen: {p.name} drifted"
