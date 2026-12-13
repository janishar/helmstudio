> approved 2026-12-09 (owner: "yes approved"), built in alpha.13 row 51 (plan 68 phase 5; docs/mock/MixerBusesBoard.dc.html BU6, MixerBoard MX4)

# ParametricEQ

The 8-band EQ popup (`mx-pop pq`, 366px) for a track, a group, an FX bus's return and the master. Replaces the 3-band
EQ popup (Low, Mid, High); old settings land as bands 1-3.

## Anatomy

- **Header** as every effect popup: EQ, the owner (`zdim`: "Vocals", "Drums" + Group tag, "Hall" + FX 1 tag,
  "Master"), Reset `mx-rst`, on/off `mx-tgl`.
- **Graph** `mx-eq pq-eq`: 336 × 140, `in`; log 20 Hz-20 kHz (lines at 50, 100, 200, 500, 1k, 2k, 5k, 10k; labels
  100, 1k, 10k), ±18 dB (dashed ±12, labels), mono 8px `t2` labels. The summed curve in `a1` (2.5px, 4px glow). The
  selected band's own response filled in its colour at 30 %.
- **Dots**: one per band, 15px, the band's number (8px 800) on its fixed colour, 1.2px white ring; off bands hollow
  (`in` fill, colour ring at 60 %, `t2` number); the selected dot gets a 23px `t1` ring. Cuts and notch sit on 0 dB.
- **Band tiles** `pq-b`: 8 in a grid, `s1`, 9px corners: number and the type glyph (16 × 12) in the band colour;
  selected `s4` with a 1.5px ring in its colour; off at 45 %.
- **Band row** `pq-sel`: the number disc, the type chip (glyph + name ▾; opens the type menu, a ContextMenu: Bell,
  Low shelf, High shelf, Low cut, High cut, Notch, a tick on the current), the band's switch (`mx-tgl sm`).
- **Knobs** `mx-kr`: Freq (log), Gain (bipolar from 12 o'clock; greyed "—" for cuts and notch), Q.

Band colours (fixed, both themes): `#f59e0b`, `#84cc16`, `#14b8a6`, `#38bdf8`, `#818cf8`, `#c084fc`, `#f472b6`, `#fb7185`.

## Behaviour

- Dot: drag ↕ dB (0.5 steps, ±18) ↔ Hz (log), wheel Q (0.1-18), double-click resets the band; dragging an off band
  turns it on; one edit on release. Click a tile or dot selects the band. Keys: Tab next band, arrows ↑ ↓ 0.5 dB,
  ← → ⅙ octave (Shift 5 dB, 1 octave). Screen readers: "Band 5 Bell, −3.0 dB at 350 Hz, Q 2".
- New EQ: 1 Low shelf 120 Hz, 2 Bell 1.2 kHz, 3 High shelf 8 kHz on at 0 dB; 4 Low cut 30 Hz, 5 Bell 250 Hz,
  6 Bell 3 kHz, 7 Notch 6 kHz, 8 High cut 18 kHz off.
- The Inspector's EQ row shows the count of bands on ("6 bands").

## Themes

Every surface a token; Parchment (BU6) draws the graph on `in` cream with the `a1` brick curve.

## As built (alpha.13 row 51)

- `ParametricEQ` in web_service/components/mixer/strips.tsx; each edit is one `eq` op with `band` and `band_set`
  (the switch `set {on}`, Reset `reset: true`). The type chip opens the shared menu (`eq.band.type.*`, the Assistant's
  `chip:<owner>:eq:<band>`); its glyphs are the tiles' own.
- Curve and dots are the RBJ biquads the render runs (`rbj`, `bandDb` in lib/mixer.ts, 48 kHz); the live engine
  builds bells, cuts and notches as BiquadFilterNodes and shelves as IIRFilterNodes (swapped with a 20 ms crossfade).
- The popup widens to 366px when it holds the EQ (`.mx-pop:has(.pq-eq)`). The first band that changes the sound opens
  selected. Screen readers: "5 Bell −3.0 dB at 350 Hz".

## Cut slope and Q drags (alpha.16 row 1; boards BU6, BU6a, BU6b; built)

- **Slope chip** `pq-sl`: on a Low cut or High cut band only, in the band row after the type chip. Two radios "12" and
  "48" (dB/oct, the title says so): a 2px-padded pill on `s1` with a 1px `s3` ring, buttons 22px, `mono` 11/700 `t2`;
  the checked one `s5` with `t1`. New and migrated cuts are 12. 48 = four 12 dB biquads in series, three at Q 0.707
  and the band's Q on the last (its resonance), the same live and in render (`MixEQBand.slope`, API 1.166; `cascade`
  in lib/mixer.ts); the curve draws the cascade. Double-click puts a 48 cut back to 12.
- **Q drags** (as EQ Eight): on a cut or notch dot, ↕ sets Q (they have no gain); on any dot, ⌥ + drag sets Q. Wheel Q
  stays. While dragging, a ↕ mark beside the dot and an `a1` tag above it (`pq-tg`, `mono` 9/700 `on1`): "Q 1.2",
  "⌥ Q 0.60". The Q knob follows (and shows "0.60", "1.2", "4": `qText`). ↕ Q doubles every 40 curve units up; ⌥ keeps
  Hz and dB. One edit on release, as today.
