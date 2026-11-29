"""The revoice child's numpy side (no torch, no models): spans from a diarization, other sounds, levels, pieces for the
MPS fix, fitting and the mix. `python mix.py` runs its self-check."""

import numpy as np

SR = 48000
FRAME = 0.02  # s, the level frame
FLOOR_DB = -90.0
MERGE_S = 0.25  # a speaker's spans closer than this are one
OTHER_MIN_S = 0.15
OTHER_BELOW_DB = 20.0  # an "other" frame: louder than the dialogue level minus this
PIECE_S = 3.0  # Seed-VC on MPS: no piece longer than this
SEARCH_S = 0.5
QUIET_S = 0.02
XFADE_S = 0.04  # between pieces
EDGE_S = 0.01  # fades at span edges


def db(x: np.ndarray) -> float:
    return max(FLOOR_DB, float(10 * np.log10(np.mean(np.square(x, dtype=np.float64)) + 1e-12))) if len(x) else FLOOR_DB


def frame_db(mono: np.ndarray, sr: int = SR) -> np.ndarray:
    n = int(FRAME * sr)
    k = len(mono) // n
    e = np.square(mono[: k * n].astype(np.float64)).reshape(k, n).mean(1)
    return np.maximum(FLOOR_DB, 10 * np.log10(e + 1e-12))


def active_db(mono: np.ndarray, sr: int = SR, gate: float = -60.0) -> float:
    """RMS dBFS over the frames above `gate` (the active parts); FLOOR_DB when none."""
    f = frame_db(mono, sr)
    on = f > gate
    return round(float(10 * np.log10(np.mean(10 ** (f[on] / 10)))), 1) if on.any() else FLOOR_DB


def merge(spans: list[tuple[float, float]], gap: float) -> list[tuple[float, float]]:
    out: list[list[float]] = []
    for s, e in sorted(spans):
        if out and s - out[-1][1] < gap:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [(a, b) for a, b in out]


def speakers(turns: list[tuple[float, float, str]]) -> list[dict]:
    """Diarization turns (start, end, label) → S1.. in order of first speech, spans merged and rounded."""
    order = list(dict.fromkeys(lab for _, _, lab in sorted(turns)))
    out = []
    for i, lab in enumerate(order):
        sp = merge([(s, e) for s, e, la in turns if la == lab], MERGE_S)
        sp = [{"start": round(s, 3), "end": round(e, 3)} for s, e in sp]
        out.append({"id": f"S{i + 1}", "spans": sp, "seconds": round(sum(x["end"] - x["start"] for x in sp), 3)})
    return out


def others(mono: np.ndarray, spans: list[tuple[float, float]], level_db: float, sr: int = SR) -> list[dict]:
    """Sound in the dialogue stem outside every speaker span, louder than level_db - OTHER_BELOW_DB, ≥ OTHER_MIN_S."""
    f = frame_db(mono, sr)
    on = f > max(-60.0, level_db - OTHER_BELOW_DB)
    t = np.arange(len(f)) * FRAME
    for s, e in spans:
        on[(t + FRAME > s) & (t < e)] = False
    out, i = [], 0
    while i < len(on):
        if on[i]:
            j = i
            while j < len(on) and on[j]:
                j += 1
            if (j - i) * FRAME >= OTHER_MIN_S:
                out.append({"start": round(i * FRAME, 3), "end": round(j * FRAME, 3)})
            i = j
        else:
            i += 1
    return out


def cuts(mono: np.ndarray, sr: int = SR) -> list[int]:
    """Cut points (samples) for a span longer than PIECE_S: the quietest QUIET_S window in the SEARCH_S before each
    PIECE_S mark from the last cut, so no piece is longer than PIECE_S."""
    n, w, out, cur = len(mono), int(QUIET_S * sr), [], 0
    e = np.square(mono.astype(np.float64))
    while n - cur > PIECE_S * sr:
        hi = cur + int(PIECE_S * sr)
        lo = hi - int(SEARCH_S * sr)
        c = np.convolve(e[lo:hi], np.ones(w), "valid")  # c[k]: energy of lo+k .. lo+k+w
        cur = lo + int(np.argmin(c)) + w // 2
        out.append(cur)
    return out


def pieces(n: int, at: list[int], sr: int = SR) -> list[tuple[int, int]]:
    """(a, b) per piece, widened by half the crossfade on each inner side."""
    h = int(XFADE_S * sr) // 2
    edges = [0, *at, n]
    last = len(edges) - 2
    return [(edges[i] - h if i else 0, edges[i + 1] + h if i < last else n) for i in range(last + 1)]


def fit(y: np.ndarray, n: int) -> np.ndarray:
    return y[:n] if len(y) >= n else np.pad(y, (0, n - len(y)))


def join(parts: list[np.ndarray], spans: list[tuple[int, int]], n: int) -> np.ndarray:
    """Pieces (each already fitted to its span) laid at their places, linear crossfades where they overlap."""
    out = np.zeros(n, np.float32)
    for k, ((a, b), y) in enumerate(zip(spans, parts)):
        w = np.ones(b - a, np.float32)
        if k:
            ov = spans[k - 1][1] - a
            w[:ov] = np.linspace(0, 1, ov, endpoint=False)
        if k + 1 < len(spans):
            ov = b - spans[k + 1][0]
            w[-ov:] = np.linspace(1, 0, ov, endpoint=False)
        out[a:b] += y * w
    return out


def place(dialogue: np.ndarray, conv: np.ndarray, a: int, orig_mono: np.ndarray, sr: int = SR) -> None:
    """Replace dialogue[a:a+len(conv)] (stereo, in place) by conv matched to the original span's loudness, with
    EDGE_S crossfades to the original at both edges."""
    n = len(conv)
    conv = conv * np.sqrt(np.mean(np.square(orig_mono, dtype=np.float64)) / max(np.mean(np.square(conv)), 1e-12))
    f = min(int(EDGE_S * sr), n // 2)
    w = np.ones(n, np.float32)
    w[:f], w[n - f :] = np.linspace(0, 1, f), np.linspace(1, 0, f)
    seg = dialogue[a : a + n]
    seg[:] = seg * (1 - w)[:, None] + (conv * w).astype(np.float32)[:, None]


if __name__ == "__main__":
    turns = [(0.0105, 1.0, "b"), (1.1, 1.75, "b"), (2.31, 4.79, "a"), (5.0, 5.1, "b")]
    sp = speakers(turns)
    assert [s["id"] for s in sp] == ["S1", "S2"] and sp[0]["spans"] == [
        {"start": 0.011, "end": 1.75}, {"start": 5.0, "end": 5.1}]  # fmt: skip
    rng = np.random.default_rng(0)
    m = np.zeros(SR * 5, np.float32)
    m[: SR * 4] = rng.normal(0, 0.1, SR * 4)
    m[int(2.7 * SR) : int(2.72 * SR)] = 0  # the quiet point
    at = cuts(m[: int(3.4 * SR)])
    assert len(at) == 1 and abs(at[0] - int(2.71 * SR)) < 0.005 * SR, at
    assert cuts(m[: 3 * SR]) == []
    ps = pieces(int(3.4 * SR), at)
    assert ps[0][0] == 0 and ps[-1][1] == int(3.4 * SR) and all(b - a <= PIECE_S * SR + 0.03 * SR for a, b in ps)
    ones = join([np.ones(b - a, np.float32) for a, b in ps], ps, int(3.4 * SR))
    assert np.allclose(ones, 1, atol=1e-3)
    o = others(m, [(0.0, 1.8), (2.4, 5.0)], -20.0)
    assert o and o[0]["start"] >= 1.78 and o[0]["end"] <= 2.42, o
    d = np.zeros((SR, 2), np.float32)
    place(d, np.ones(SR // 2, np.float32), 100, np.full(SR // 2, 0.5, np.float32))
    assert abs(d[SR // 4, 0] - 0.5) < 1e-4 and d[99, 0] == 0
    print("mix ok")
