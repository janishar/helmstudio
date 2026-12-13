"""A short reason for an ABC score that fails upstream's checker (vendor/abc_tools.py): "Bar 12: 5 beats", as the
Score editor shows it (plan 69 phase 5). Standard library only: YuE2's score stage and ACE Music's (plan 81: the same
two-voice dialect) share it."""

import re

# abc_tools' failures as the Score editor shows them (plan 69 phase 5): "Bar 12: 5 beats"
SHORT = (
    (r"duration (\S+) quarter notes != meter duration \S+", lambda m: f"{_beats(m[1])} beats"),
    (r"note/rest exceeds meter duration", lambda m: "over the bar"),
    (r"event after the measure end", lambda m: "over the bar"),
    (r"unsupported token at '(.{0,12})", lambda m: f"can't read {m[1].strip()}"),
    (r"unsupported duration (\d+)", lambda m: f"length {m[1]} (tie shorter notes)"),
    (r"unsupported chord '([^']*)'", lambda m: f"chord {m[1]}"),
)


def _beats(text: str) -> str:
    from fractions import Fraction

    n = Fraction(text)
    return str(n.numerator) if n.denominator == 1 else f"{float(n):g}"


def reason(error: str) -> str:
    """A short reason for an ABC check failure: "Bar 12: 5 beats", else the checker's own words, cut."""
    bar = re.search(r"\bbar (\d+): (.*)", error)
    where, what = (f"Bar {bar[1]}: ", bar[2]) if bar else ("", error)
    for pattern, short in SHORT:
        if m := re.search(pattern, what):
            return where + short(m)
    what = what.split(";")[0].strip()
    text = where + (what[:1].upper() + what[1:] if not where else what)
    return text if len(text) <= 80 else text[:79] + "…"
