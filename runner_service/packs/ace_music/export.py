"""An ACE Music take's ABC score as MIDI and MusicXML (plan 81 decision 10: Create's Download ABC · MIDI · MusicXML),
written when the take is made. The notes are the ones upstream's own checker reads (packs/yue2/vendor/abc_tools.py:
ACE Music writes the same two-voice dialect, Vocal and Ins), so a score it reads converts; one it cannot read has no
exports (the take keeps its ABC). Standard library only.

ponytail: notes and rests only; chord symbols stay in the ABC (MusicXML <harmony> when someone asks)."""

from fractions import Fraction
from math import lcm
from xml.sax.saxutils import escape

PPQ = 480  # MIDI ticks a quarter note
CHANNELS = {"Vocal": 0, "Ins": 1}
SHARPS = (
    ("C", 0),
    ("C", 1),
    ("D", 0),
    ("D", 1),
    ("E", 0),
    ("F", 0),
    ("F", 1),
    ("G", 0),
    ("G", 1),
    ("A", 0),
    ("A", 1),
    ("B", 0),
)
FLATS = (
    ("C", 0),
    ("D", -1),
    ("D", 0),
    ("E", -1),
    ("E", 0),
    ("F", 0),
    ("G", -1),
    ("G", 0),
    ("A", -1),
    ("A", 0),
    ("B", -1),
    ("B", 0),
)
# MusicXML note types in quarters, longest first, dotted ones beside them
TYPES = sorted(
    [
        (Fraction(q) * f, name, dots)
        for q, name in (
            (4, "whole"),
            (2, "half"),
            (1, "quarter"),
            (Fraction(1, 2), "eighth"),
            (Fraction(1, 4), "16th"),
            (Fraction(1, 8), "32nd"),
            (Fraction(1, 16), "64th"),
        )
        for f, dots in ((1, 0), (Fraction(3, 2), 1))
    ],
    reverse=True,
)


def exports(abc: str) -> dict[str, bytes]:
    """{midi, musicxml} for a score the checker reads, else {}."""
    from packs.yue2.vendor.abc_tools import parse_abc

    try:
        score = parse_abc(abc.rstrip())  # ACE Music ends its score with blank lines
    except ValueError:
        return {}
    return {"midi": midi(score), "musicxml": musicxml(score)}


# --- MIDI (type 1: a tempo track, then one track per voice)


def _var(n: int) -> bytes:
    out = [n & 0x7F]
    while n := n >> 7:
        out.append(0x80 | (n & 0x7F))
    return bytes(reversed(out))


def _track(events: list[tuple[int, bytes]]) -> bytes:
    body, at = b"", 0
    for tick, data in sorted(events, key=lambda e: (e[0], e[1][0] & 0xF0 != 0x80)):  # note-offs first at a tick
        body += _var(tick - at) + data
        at = tick
    body += b"\x00\xff\x2f\x00"
    return b"MTrk" + len(body).to_bytes(4, "big") + body


def midi(score) -> bytes:
    n, d = score.voices["Vocal"].bars[0][2] if score.voices["Vocal"].bars else (4, 4)
    tempo = [(0, b"\xff\x51\x03" + (60_000_000 // score.bpm).to_bytes(3, "big")),
             (0, b"\xff\x58\x04" + bytes([n, d.bit_length() - 1, 24, 8]))]  # fmt: skip
    tracks = [_track(tempo)]
    for name, voice in score.voices.items():
        ch = CHANNELS[name]
        events = [(0, b"\xff\x03" + _var(len(name)) + name.encode())]
        for onset, pitch, length in voice.notes:
            on, off = round(onset * PPQ), round((onset + length) * PPQ)
            events += [(on, bytes([0x90 | ch, pitch, 96])), (off, bytes([0x80 | ch, pitch, 0]))]
        tracks.append(_track(events))
    return b"MThd" + (6).to_bytes(4, "big") + (1).to_bytes(2, "big") + len(tracks).to_bytes(2, "big") + \
        PPQ.to_bytes(2, "big") + b"".join(tracks)  # fmt: skip


# --- MusicXML (score-partwise 4.0: a part per voice, a measure per bar, notes split at barlines and tied)


def _fifths(key: str) -> int:
    from packs.yue2.vendor.abc_tools import KEYS

    return KEYS[key]


def _pieces(length: Fraction) -> list[tuple[str, int, Fraction]]:
    """(type, dots, quarters) adding up to `length`, longest first."""
    out = []
    for q, name, dots in TYPES:
        while length >= q:
            out.append((name, dots, q))
            length -= q
    return out


def _note(pitch: int | None, q: Fraction, name: str, dots: int, div: int, start: bool, stop: bool, fifths: int) -> str:
    if pitch is None:
        head = "<rest/>"
    else:
        step, alter = (SHARPS if fifths >= 0 else FLATS)[pitch % 12]
        head = f"<pitch><step>{step}</step>{f'<alter>{alter}</alter>' if alter else ''}<octave>{pitch // 12 - 1}</octave></pitch>"
    ties = (['<tie type="stop"/>'] if stop else []) + (['<tie type="start"/>'] if start else [])
    tied = (['<tied type="stop"/>'] if stop else []) + (['<tied type="start"/>'] if start else [])
    return (f"<note>{head}<duration>{int(q * div)}</duration>{''.join(ties)}<type>{name}</type>{'<dot/>' * dots}"
            + (f"<notations>{''.join(tied)}</notations>" if tied else "") + "</note>")  # fmt: skip


def _measure(voice, start: Fraction, length: Fraction, div: int, fifths: int) -> list[str]:
    """The notes and rests of the bar [start, start + length), notes crossing its edges split and tied."""
    out, at, end = [], start, start + length
    for onset, pitch, dur in voice.notes:
        a, b = max(onset, start), min(onset + dur, end)
        if b <= a:
            continue
        if a > at:  # a rest before it
            out += [_note(None, q, n, dots, div, False, False, fifths) for n, dots, q in _pieces(a - at)]
        parts = _pieces(b - a)
        for i, (n, dots, q) in enumerate(parts):
            first, last = i == 0, i == len(parts) - 1
            out.append(_note(pitch, q, n, dots, div, not last or b < onset + dur, not first or a > onset, fifths))
        at = b
    if at < end:
        out += [_note(None, q, n, dots, div, False, False, fifths) for n, dots, q in _pieces(end - at)]
    return out


def musicxml(score) -> bytes:
    voices = list(score.voices.items())
    times = [t for _, v in voices for o, _, d in v.notes for t in (o, d)] + [b[1] for _, v in voices for b in v.bars]
    div = lcm(*(Fraction(t).denominator for t in times)) if times else 1
    parts, lists = [], []
    for i, (name, voice) in enumerate(voices, 1):
        lists.append(f'<score-part id="P{i}"><part-name>{escape(name)}</part-name></score-part>')
        measures, meter, key = [], None, None
        keys = sorted(voice.keys)
        for m, (start, length, bar_meter) in enumerate(voice.bars, 1):
            now = [k for t, k in keys if t < start + length][-1]
            fifths = _fifths(now)
            attrs = []
            if m == 1:
                attrs.append(f"<divisions>{div}</divisions>")
            if now != key:
                mode = "minor" if now.endswith("m") else "major"
                attrs.append(f"<key><fifths>{fifths}</fifths><mode>{mode}</mode></key>")
            if bar_meter != meter:
                attrs.append(f"<time><beats>{bar_meter[0]}</beats><beat-type>{bar_meter[1]}</beat-type></time>")
            if m == 1:
                attrs.append("<clef><sign>G</sign><line>2</line></clef>")
            key, meter = now, bar_meter
            head = f"<attributes>{''.join(attrs)}</attributes>" if attrs else ""
            if m == 1 and i == 1:
                head += (f'<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'
                         f"<per-minute>{score.bpm}</per-minute></metronome></direction-type>"
                         f'<sound tempo="{score.bpm}"/></direction>')  # fmt: skip
            body = "".join(_measure(voice, start, length, div, fifths))
            measures.append(f'<measure number="{m}">{head}{body}</measure>')
        parts.append(f'<part id="P{i}">{"".join(measures)}</part>')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
            '"http://www.musicxml.org/dtds/partwise.dtd">\n'
            f'<score-partwise version="4.0"><part-list>{"".join(lists)}</part-list>{"".join(parts)}</score-partwise>\n'
            ).encode()  # fmt: skip
