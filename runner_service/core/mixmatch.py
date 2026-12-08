"""A mix's reference match (API 1.149, contracts/README.md "Mixer: render"; plan 64 "Reference mastering" option 1,
our own code, no Matchering): the tone curve and width that move a mix towards a reference, as the ffmpeg filters
the master's `{match}` placeholder takes.

Here, not in studio (Go first): studio holds no audio and no ffmpeg; the samples exist only on the runner, and a
round trip of the band levels through studio would need a second job for a few lines of arithmetic. No numpy (the
runner's base env has none): ffmpeg measures the bands.

Recipe (plan 64): each file's mid ((L+R)/2) through a 1/3-octave band-pass (biquad, Q 4.318) at each of CENTRES, its
RMS (astats); per band reference − mix in dB, their mean over 100 Hz-10 kHz taken off (loudness is the target's job),
smoothed over three bands, clamped to ±CLAMP dB, times the strength → `firequalizer` gain entries at the centres; the
side/mid RMS ratio of the reference over the mix's, moved by the strength and clamped to WIDTH → `stereotools` slev.
The whole file is measured (not its loudest 30 s: a band-pass bank over a song takes seconds)."""

import re
import subprocess
from pathlib import Path

from core.media import FFMPEG, MediaError, last_line

CLAMP, WIDTH, Q = 9.0, (0.5, 2.0), 4.318
CENTRES = [round(1000 * 2 ** (k / 3), 1) for k in range(-16, 14)]  # 25 Hz .. 20 kHz
_LEVEL = re.compile(r"\[astats@(\w+) @ [^\]]+\] RMS level dB: (-?[\d.]+|-?inf)")


def analyse(path: Path, timeout: float = 1800) -> tuple[list[float | None], float | None]:
    """A file's mid RMS per CENTRES band (dB; None for silence) and its side − mid RMS (dB)."""
    stats = "astats@{}=measure_perchannel=none:measure_overall=RMS_level"
    chains = ["[0:a:0]aresample=48000,aformat=channel_layouts=stereo,asplit=2[m][s]",
              f"[m]pan=mono|c0=0.5*c0+0.5*c1,asplit={len(CENTRES) + 1}" + "".join(f"[m{i}]" for i in range(len(CENTRES) + 1)),
              f"[s]pan=mono|c0=0.5*c0-0.5*c1,{stats.format('side')}[out]",
              f"[m{len(CENTRES)}]{stats.format('mid')},anullsink"]  # fmt: skip
    chains += [f"[m{i}]bandpass=f={fc:g}:t=q:w={Q},{stats.format(f'b{i}')},anullsink" for i, fc in enumerate(CENTRES)]
    try:
        r = subprocess.run([FFMPEG or "ffmpeg", "-hide_banner", "-nostats", "-nostdin", "-protocol_whitelist", "file",
                            "-i", str(path), "-filter_complex", ";".join(chains), "-map", "[out]", "-f", "null", "-"],
                           capture_output=True, timeout=timeout, check=False)  # fmt: skip
    except subprocess.TimeoutExpired as e:
        raise MediaError("ffmpeg", f"the reference match took over {timeout:.0f} s") from e
    err = r.stderr.decode(errors="replace")
    if r.returncode:
        raise MediaError("ffmpeg", last_line(err))
    got = {name: (None if "inf" in v else float(v)) for name, v in _LEVEL.findall(err)}
    side, mid = got.get("side"), got.get("mid")
    return [got.get(f"b{i}") for i in range(len(CENTRES))], (
        side - mid if side is not None and mid is not None else None
    )


def curve(mix: list[float | None], ref: list[float | None], strength: float) -> list[tuple[float, float]]:
    """(centre Hz, gain dB) per band: reference − mix, its 100 Hz-10 kHz mean off, smoothed, clamped, × strength.
    A band silent on either side gets 0."""
    diff = [r - m if r is not None and m is not None else None for m, r in zip(mix, ref, strict=True)]
    core = [d for f, d in zip(CENTRES, diff, strict=True) if d is not None and 100 <= f <= 10000]
    mean = sum(core) / len(core) if core else 0.0
    diff = [d - mean if d is not None else 0.0 for d in diff]
    out = []
    for i, f in enumerate(CENTRES):
        near = diff[max(i - 1, 0) : i + 2]
        if i == 0 or i == len(diff) - 1:  # the edge band counts twice (as a padded edge)
            near = [diff[i], *near]
        g = min(max(sum(near) / len(near), -CLAMP), CLAMP) * strength
        out.append((f, round(g, 2)))
    return out


def width(mix_db: float | None, ref_db: float | None, strength: float) -> float:
    """The side level that moves the mix's side/mid ratio towards the reference's (both in dB), × strength, within
    WIDTH; 1 when either has no side."""
    if mix_db is None or ref_db is None:
        return 1.0
    ratio = 10 ** ((ref_db - mix_db) / 20)
    return round(min(max(1 + (ratio - 1) * strength, WIDTH[0]), WIDTH[1]), 3)


def filters(mix: Path, ref: Path, strength: float) -> str:
    """The `{match}` filters for a pre-master file and a reference file at strength 0-1."""
    (mb, ms), (rb, rs) = analyse(mix), analyse(ref)
    entries = ";".join(f"entry({f:g},{g:g})" for f, g in curve(mb, rb, strength))
    return f"firequalizer=gain_entry='{entries}',stereotools=slev={width(ms, rs, strength):g}"
