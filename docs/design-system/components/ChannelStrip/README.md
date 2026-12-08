> approved 2026-12-08, built in alpha.13 row 7

# ChannelStrip

One stem's strip in the console (`mx-st` in the `mx-con` well; board docs/mock/MixerBoard.dc.html, MX1 Mixer page, MX3 states and menus, MX5 automation, MX7 Parchment).

## Anatomy (top to bottom)

- **Well** `mx-con`: `in` ground, 12px padding, 10px gap, inset shadow; ends with the dashed **add** tile `mx-add` (44px, 1.5px `dash` border, "+") and the MasterStrip.
- **Card** `mx-st`: 104px wide, `s2`, 1px `t1` 7% border, 20/20/20/8 corners, 10px 8px padding, 6px gap, two soft `shd` shadows.
- **Colour bar** `mx-bar`: 30 × 5 pill in the stem gradient (`--c1`, `--c2`).
- **Name** `nm`: 12px 700, ellipsis at 86px. **Source** `mx-src`: mono 10px `t2` ("♪ vocals", or the take's short name).
- **Effect chips** `mx-fx`: EQ, Comp, Rev, Dly, Lim; 15px rows, 2px gap, 7px corners, 10px 700; off `t1` 5% and `t2`; on `a1` 18% on `s3`, `t1`; the amount on the right in mono 9px ("3:1", "−18", "1/8", "−1"); `hot` (its popup open) a 1.5px `a1` ring. A click opens the effect popup; right-click Bypass, Copy, Paste, Reset.
- **Pan** RotaryKnob (40px) and its readout.
- **S M A** `mx-bt`: 24px squares, 8px corners, 11px 800, `t1` 7% and `t2` off. On: Solo `#f59e0b` on `#1c1206`, Mute `#f43f5e` on white, Automation `a2` on `on2`, each with a 2px 8px glow of its colour.
- **Fader** `mx-fd` (`--fh`, 100px): the dB scale `mx-sc` (mono 8px `t2`, "0" in `t1b` 700; +6, 0, −6, −12, −24, −∞), the 6px track `mx-ft` (`t1` 10%) with the 0 dB tick `un` and the fill `fl` (`a1` 40%) up to the cap, the 18px round cap `mx-th` (`a1`, a 3px `s2` ring, a 12px `a1` glow, a 2px grip line), then the LevelMeter.
- **dB** `mx-db`: mono 700 11px `t1b`, tabular ("−3.0"; "0.0" in `a1` with `u`; over 0 in `#f43f5e` with `bad`).

## Effect popups (MX4)

`mx-pop`: 300px, `s2`, 20/20/20/8 corners; header name, track (`zdim`), on/off `mx-tgl`; knobs `mx-kc` (RotaryKnob 44px); fits one popup.

- **EQ**: curve, Low, Mid, High (dB) and their Hz. Each dot is a slider: drag ↕ dB (0.5 steps, ±18), ↔ Hz (log; Low 20–500, Mid 200–8k, High 2k–20k), live, one edit on release; arrows ↑ ↓ 0.5 dB, ← → ⅙ octave (Shift 5 dB, 1 octave); double-click resets to 0 dB at 120 Hz, 1.2 kHz, 8 kHz; focus ring `a1`; "Mid +2.0 dB at 1.2 kHz" to screen readers.
- **Comp**: Thresh, Ratio, Makeup; GR meter `mx-gr`; Gentle, Vocal, Punch.
- **Reverb**: Send; Room | Hall | Plate; bus.
- **Delay**: ms | Sync (seg); Time ("1/8" synced to the BPM, or ms), Feedback, Mix; note chips 1/4, 1/8, 1/8., 1/16; Ping-pong switch; Tempo (BPM).
- **Limiter**: Ceiling (dB), Release (ms); GR meter `mx-gr`.

Each maps to an ffmpeg filter for the export (plan 64).

## Automation lane (MX5)

`mx-al` under its track: lane tabs Vol | Pan | Rev | Dly (seg, 24px, 5px padding, 11px); the sends' lanes automate the Reverb and Delay sends. Lane menu: Volume, Pan, Reverb send, Delay send, Clear lane, Hide lane.

## States (MX3)

Normal; **muted** (M on, card `dimd` at .45); **soloed** (S on, the others' pills dimmed); **clipping** (clip light on, dB `bad`); **automated** (A on, the cap `au` in `a2` with its glow; the lane opens under the track, MX5); **selected** `sel` (`0 0 0 2px t1` ring; the Inspector shows it).

Right-click (shared ContextMenu, MX3): Rename, Colour ›, Duplicate, Split stems, Regenerate part › (Repaint section, Cover, New take), Show in Gallery, Delete (red, last).

## Themes

Every surface is a token; the stem colours, S and M colours and LED colours are fixed. Parchment (MX7): white cards on the `in` well, `a1` brick red.

## As built (alpha.13 row 7)

- Chips, S M A and the knob are buttons and sliders (keys: ↑ ↓, Shift fine; double-click resets the knob to its centre and the fader to 0 dB).
- Delay popup: Tempo is a number field (20-300 BPM); the knob's Time steps through 1/4, 1/8, 1/8., 1/16 when synced.
- The Inspector (Track) is MixerInspector: Level (Volume, Pan as knobs), Effects (EQ, Comp, Reverb, Delay, Limiter with
  icon, value and switch), Automation; an effect row opens its popup. Clip: Start, Length, Level, Fade in, Fade out, Clip ›.
- A clip pill names its track on the track's first clip only (as the board draws it).
- Regenerate part is greyed with "Not ready yet" (the music pack). Split stems (the empty state's tile, Add, the strip
  menu) opens the Split stems dialog (MX2, a Modal 460 wide in ExportDialog's option-A parts): the source take with
  Change, the parts as a Segmented of toggles (Vocals Drums Bass Other, plus Guitar Piano for BS-Roformer-SW), a Model
  setting card; foot "4 stems", then "Splitting 40%", errors inline (a model not on this Mac links to Models). Its
  stems land as tracks named by part. A strip already a stem greys Split stems "Already a stem".
