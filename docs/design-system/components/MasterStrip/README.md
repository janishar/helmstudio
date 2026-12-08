> approved 2026-12-08, built in alpha.13 row 7

# MasterStrip

The console's last strip (`mx-ms`; board docs/mock/MixerBoard.dc.html, MX1, MX6 Export, MX7): the mix bus with loudness, compare, spectrum, true peak, limiter, reference and target.

## Anatomy

- **Card** `mx-ms`: 212px, `s2`, a 2px `a1` 45% border, 20/20/20/8 corners, larger shadow; `margin-left:auto` so it sits at the right end of the well.
- **Colour bar** 44px in `a1` → `a2`; **name** "Master" 11px 800, caps, .1em, `a1`.
- **Body** `mx-mb`: left the fader (ChannelStrip's, stretched to the card) with the wide LevelMeter (`mx-mt w`); right the column `mx-mc`:
  - **LUFS** `mx-lufs`: 30px, `a1` 12% fill, `a1` 28% ring, the integrated loudness mono 700 17px ("−14.2"), "LUFS" mono 9px.
  - **A/B** `mx-ab`: two 22px halves, mono 700 9px: "A Mix" on `#f59e0b`, "B Master" on `a1` (the one heard is filled).
  - **Spectrum** `mx-spc`: 52px `in` well; 19 bars 3.6px every 5.8px, 1.5 corners, filled by the `#mxspg` gradient (teal `#0d9488` → `#2dd4bf` → sky `#38bdf8` → amber `#f59e0b` at the top), each with a 1.5px `#f87171` peak line.
  - **True peak** `mx-kv2`: "TP" `t2` and the value `t1b` 700 ("−1.1").
  - **Limiter** `mx-kv2` with a 28 × 16 switch `mx-tgl` (`a1` on, `s4` off).
  - **Reference** chip "Reference ▾" above the target: opens the Reference popup (MX4): Take | Upload (seg), the picked take (name, its LUFS), Amount knob, Match switch. Matches the master's tone and loudness to that track (non-GPL library, plan 64). As built (alpha.13 row 7): Match is the header switch, the picked take's row has Remove, and a **Hear** switch plays the reference in place of the mix (the A/B against it, loudness as it is).
  - **Target** chip at the foot: "−14 ▾" (LUFS targets −14, −16, −9; plan 64).
- **dB** under it, "0.0" in `a1`.

## Behaviour

Export (MX6) with a target runs two-pass loudnorm and the limiter; the render is a new music take. Right-click: Reset, Target ›, Limiter off, Compare Mix · Master. A/B stays Mix | Master.

## Themes

Tokens throughout; the spectrum and A colours are fixed. Parchment: the `a1` border and LUFS read brick red on white.

## As built (alpha.13 row 7)

- LUFS reads "—" until something plays; then the integrated loudness of what is heard since Play (K-weighted; B adds the master's loudness gain). TP is the loudest sample out.
- The target chip opens the shared menu (−14, −16, −9 LUFS, As mixed).
