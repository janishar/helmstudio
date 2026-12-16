> approved 2026-12-08, built in alpha.13 row 7; look C · Studio chosen 2026-12-08 (owner: "C"; docs/mock/MixerStripOptions.dc.html)

# ChannelStrip

One stem's strip in the console (`mx-st` in the `mx-con` well; board docs/mock/MixerBoard.dc.html, MX1 Mixer page, MX3 states and menus, MX5 automation, MX7 Parchment).

## Anatomy (top to bottom)

- **Well** `mx-con`: `in` ground, 12px padding, 10px gap, inset shadow; ends with the dashed **add** tile `mx-add` (44px, 1.5px `dash` border, "+") and the MasterStrip.
Look C · Studio: hardware depth, every readout in a sunken `in` screen.

- **Card** `mx-st`: 104px wide, 20/20/20/8 corners, 10px 8px padding, 6px gap; a bevelled body: `s3` → `s2` (22%) → `s2` (80%) → `shd` 10% on `s2`, 1px `t1` 10% border, inset `rgba(255,255,255,.12)` top light, inset 2px `shd` 30% bottom, `0 6px 14px` `shd` 35% drop. `--kc` is the track colour `--c1`.
- **Screen** `mx-scr`: 90px, `in`, 12/12/12/5 corners, 5px 3px 4px padding, inset `0 2px 5px` `shd` 55%. Holds the **name** `nm` (11px 700 in `--c1`, an 8px `--c1` 50% glow, ellipsis at 84px) and the **mini spectrum** `sp` (84 × 20 canvas, 14 bars 4.4px every 6px, 1px corners). Playing: live bars from the track's own small FFT (64 bins), filled `--c1` → `--c2` (70%) → `#f43f5e` at the top. Stopped, silent, muted, off or with reduced motion: a flat dashed line (1.5px stubs) in `--c1`; muted and off grey it at .4. The source ("♪ vocals") is the screen's tooltip.
- **Effects** `mx-fx`: EQ, Comp, Rev, Dly, Lim as LED rows in a sunken panel (`shd` 14% on `s2`, 4px padding, 10/10/10/4 corners, inset shadow); rows 14px, 1px gap, 10px 700; a 7px LED `i` then the label, the amount right in mono 9px ("3:1", "−18", "1/8", "−1"). Off: a dark LED, `t2` text. On: the LED lit in its effect's fixed colour `--fx` (white core, 6px glow), `t1` text. Effect colours (the Inspector's): EQ `#e0a030`, Comp `#e0663a`, Rev `#8a6cf0`, Dly `#2f9fe0`, Lim `#e0457a` (`--fx-eq` … `--fx-lim`). `hot` (its popup open) a 1.5px `a1` ring. A click opens the effect popup; right-click Bypass, Copy, Paste, Reset.
- **Pan** glass RotaryKnob (40px): `#gl-rim` ring, `#gl-body` dark glass, `#gl-spec` shine, a `t2` top dot; arc and pointer in `--kc`, flat (no glow or shadow; owner, 2026-12-08). Readout under it.
- **S M A** `mx-bt` keycaps: 24px, 7px corners, `s4` → `s3`, inset top light, 2px `shd` 40% key edge, 11px 800 `t2`. On: Solo `#fbbf24` → `#f59e0b` (edge `#b45309`), Mute `#fb7185` → `#e11d48` (edge `#9f1239`, white text), Automation `a2` (edge `shd` 50% on `a2`, `on2` text), each with a 10px glow of its colour.
- **Fader** `mx-fd` (`--fh`, 100px; 8px above it for the clip LED, clear of S M A; an output chip `bu-out` keeps 6px above the pan value): the dB scale `mx-sc` (mono 8px `t2`, "0" in `t1b` 700; +6, 0, −6, −12, −24, −∞), the 8px sunken track `mx-ft` (`in`, inset shadow) with the 0 dB tick `un` and the fill `fl` (`--c1` 35%, 2px inset) up to the cap, the **metal cap** `mx-th` (26 × 16, 4px corners, `#e8eaed` → `#9aa1a9` → `#c9ced4` → `#8a9099`, dark 1px ring, drop shadow) with a 2px line in `--c1` (glowing; `a2` when automated `au`, `t2` when muted), then the LevelMeter.
- **LevelMeter** `mx-mt`: 18px, 5px corners, `in`, inset shadow; two channels of LED segments (3px lit, 2px gap): green `#22c55e` to 62 %, amber `#f59e0b` to 86 %, red `#f43f5e` above; a 3px peak hold in its zone's colour; the clip light on top.
- **dB** `mx-db`: a small screen (`in`, 6px corners, 1px 7px padding, inset shadow), mono 700 11px in `--c1`, tabular ("−3.0"; "0.0" in `a1` with `u`; over 0 in `#f43f5e` with `bad`; muted `t2`).

## Effect popups (MX4)

`mx-pop`: 300px, `s2`, 20/20/20/8 corners; header name, track (`zdim`), Reset `mx-rst`, on/off `mx-tgl`; knobs `mx-kc` (RotaryKnob 44px); fits one popup.

- **Reset** `mx-rst` (every popup, Reference too): lucide RotateCcw 14px in a 24px ghost button, no fill or border, `t2`, `t1` on hover, focus ring on keys only; tooltip "Reset", label "Reset EQ". One edit back to the effect's defaults, its switch kept (Reference: Amount 70); greyed at defaults. Quieter than the popup's own controls. The chip menu's Reset does the same.

- **EQ**: curve, Low, Mid, High (dB) and their Hz. Each dot is a slider: drag ↕ dB (0.5 steps, ±18), ↔ Hz (log; Low 20–500, Mid 200–8k, High 2k–20k), live, one edit on release; arrows ↑ ↓ 0.5 dB, ← → ⅙ octave (Shift 5 dB, 1 octave); double-click resets to 0 dB at 120 Hz, 1.2 kHz, 8 kHz; focus ring `a1`; "Mid +2.0 dB at 1.2 kHz" to screen readers.
- **Comp**: Thresh, Ratio, Makeup; GR meter `mx-gr`; Gentle, Vocal, Punch.
- **Reverb**: Send; Room | Hall | Plate; bus.
- **Delay**: ms | Sync (seg); Time ("1/8" synced to the BPM, or ms), Feedback, Mix; note chips 1/4, 1/8, 1/8., 1/16; Ping-pong switch; Tempo (BPM).
- **Limiter**: Ceiling (dB), Release (ms); GR meter `mx-gr`.

Each maps to an ffmpeg filter for the export (plan 64).

## Automation lane (MX5)

`mx-al` under its track: lane tabs Vol | Pan | Rev | Dly (seg, 24px, 5px padding, 11px); the sends' lanes automate the Reverb and Delay sends. Lane menu: Volume, Pan, Reverb send, Delay send, Clear lane, Hide lane.

## States (MX3)

Normal; **playing** (the screen's spectrum moves); **muted** (`mute`: M on, card `dimd` at .45, name, spectrum, fill, cap line and dB in `t2`); **soloed** (S on, the others' pills dimmed); **off** (`is-off`, the shared off look, flat grey spectrum); **clipping** (clip light on, dB `bad`); **automated** (A on, the cap's line `au` in `a2`; the lane opens under the track, MX5); **selected** `sel` (`0 0 0 2px --c1` ring with the bevel; the Inspector shows it).

Right-click (shared ContextMenu, MX3): Rename, Colour ›, Duplicate, Split stems, Regenerate part › (Repaint section, Cover, New take), Show in Gallery, Delete (red, last).

## Themes

Every surface is a token; the stem colours, S and M colours, effect colours, glass knob, metal cap and LED colours are fixed. Parchment (MX7): white bevelled cards on the `in` well, the screens in `in` cream, `a1` brick red.

## As built (alpha.13 row 7; look C, alpha.13 row 27)

- The mini spectrum: one `fft` Analyser (64 bins) per track tapped after the pan, read only while playing on the page's one frame loop (the meters'), drawn on the strip's canvas; it stops with the loop when the page is hidden and stays a flat line with `prefers-reduced-motion`.

- Chips, S M A and the knob are buttons and sliders (keys: ↑ ↓, Shift fine; double-click resets the knob to its centre and the fader to 0 dB).
- Delay popup: Tempo is a number field (20-300 BPM); the knob's Time steps through 1/4, 1/8, 1/8., 1/16 when synced.
- The Inspector (Track) is MixerInspector: Level (Volume, Pan as knobs), Effects (EQ, Comp, Reverb, Delay, Limiter with
  icon, value and switch), Automation; an effect row opens its popup. Clip: Start, Length, Level, Fade in, Fade out, Clip ›.
- A clip pill names its track on the track's first clip only (as the board draws it).
- Regenerate part is greyed with "Not ready yet" (the music pack). Split stems (the empty state's tile, Add, the strip
  menu) opens the Split stems dialog (MX2, a Modal 460 wide in ExportDialog's option-A parts): the source take with
  Change, the parts as a Segmented of toggles, each with its 14px icon (Vocals MicVocal, Drums Drum, Bass AudioWaveform, Other Waves, plus Guitar Guitar and Piano Piano for BS-Roformer-SW; six sit 3 × 2, never scrolling), a Model
  setting card; foot "4 stems", then "Splitting 40%", errors inline (a model not on this Mac links to Models). Its
  stems land as tracks named by part. A strip already a stem greys Split stems "Already a stem".

## Buses (alpha.13 row 51, plan 68; MixerBusesBoard BU1, BU3)

- **Send rows** under the inserts (`mx-fx bu-sd`): an LED row per FX bus, its name and dB; from 3 FX buses two a row
  (`two`, dB on hover); a pre-fader send's LED is a hollow ring (`i.pre`). Click turns the send on or off (a new one
  −18 dB post); right-click opens the send's menu (Post-fader, Pre-fader, Automation, Turn off).
- The Rev chip is gone (the reverb is FX 1): inserts are EQ Comp Dly Lim.
- **Output pill** `bu-out` under the pan knob: `→ Drums` in the group's colour when routed (an empty line when not,
  once the mix has a group).
- Right-click adds Output › (Master, the groups, New group) and Send to › (each FX bus with its dB, New reverb, delay
  or chorus bus).
- A group's strip is a BusStrip (group).
- Sidechain (plan 85, board MixerExtrasBoard XR10; not built): a keyed Comp shows the key ("Kick") as its LED row's value, with a 4px GR bar (`sc-gr`) under it. Arm to record sits on the lane head, not on the strip (MixerExtras).
