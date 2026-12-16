> board drawn 2026-12-16, awaiting approval (alpha.18 row 9, plan 85; docs/mock/MixerExtrasBoard.dc.html XR1-XR12, ContextMenus 39); not built

# MixerExtras

Record from a mic, a clip's own stretch and pitch, and a keyed (sidechain) compressor on the Mixer. Every element
reuses the Mixer's classes (`mx-q`, `mx-pb`, `mx-cl`, `mx-pop`, `mx-kc`, `mx-gr`, `rg-run`, `rg-vb`, `zrw`, `seg`,
`cm`); the new classes are on the board under `/* plan 85 */`.

## Record (XR1-XR5)

- **Arm** `mx-q r`: a 18px square on the lane head after M S, "R" in `bad`; armed (`on`): `bad` fill, white R, an
  8px `bad` glow. One armed track. The lane head stays 132px (its `mx-q`s 18px, 4px gaps; the name ellipsises).
- **Record button** `rec-b`: 40 × 40, 14px corners, `s3`, a 14px `bad` dot, right of Play. Counting in: `blink`
  (a 3px `bad` 45% ring). Recording: `on` (`bad` fill, a white 12px square = Stop). Unavailable: `dis` (45%), its
  reason on hover ("Mic blocked", "Needs HTTPS"). Right-click: Record ▾ (ContextMenu).
- **Time** `mx-tm rec`: the player's time in `bad` while recording.
- **Count-in beat** `rec-cnt`: a 40px `bad` circle on the armed lane at the playhead, the beat number in Bricolage
  800 20px white, a 6px `bad` 25% ring.
- **Recording clip** `rec-cl`: as a clip pill (`top/bottom 4px`, 10px corners) in `bad` 26% on `s2`, a 1.5px `bad`
  border, a live bar wave in white 55%, the label "● 0:14" (11px 700, white). Saving: a 3px white bar on its foot,
  "Saving 40%". Not saved (`err`): dashed border, "Not saved", Retry and Download WAV chips (`c sm`, 24px).
- **Input meter** `im`: "L R", two horizontal LevelMeter channels (6px, the LevelMeter's gradient pinned to the whole
  bar, 3px LEDs with 2px gaps, a 3px peak hold), the clip light (`led`, 4 × 10, `#f43f5e` when on), the level in mono
  dB. In a `zrw` under the Input chip.
- **Inspector, armed track** (Track tab): heading Input, then rows Input (`c sm` device ▾), the meter, Count-in
  (Segmented Off · 1 bar · 2 bars), Monitor (Toggle, off).
- **Notes** `xr-note`: `s2`, 1px `s5`, 14/14/14/6 corners, a 20px round glyph (`bad` "!" blocked, `warn` "!" no mic
  or plain http), one line, at most one chip ("Try again", "Open"). Words: "Mic blocked", "Mic off in System
  Settings", "No mic", "Needs HTTPS".

## Stretch and pitch (XR6-XR8)

- **Popup** (`mx-pop`, 300px, the Comp popup's frame): head "Stretch" and the clip's name (`zdim`), ↺ Reset; two
  RotaryKnobs in `mx-kc` tiles, Length (%) and Pitch (st, one decimal); rows Length "0:14.0 → 0:16.8" (mono) and
  Formants (Toggle); Apply (`k`). No scroll.
- **⌥ edge drag**: the clip's new extent as a 1.5px dashed `a1` outline (`xr-ghost`), the edge a 6px white handle with
  a 2px `a1` ring (`xr-h`), a mono tip "↔ 120%" (`xr-tip`, `s4`) above.
- **Rendering**: the running band `rg-run` over the clip at its new length, "Stretch 42%", × stops; the Inspector's
  Clip tab: heading Stretching, a `zrw on` row with the `rg-dot run`, "120% · +2 st", "42%", then Stop.
- **Done**: the version badge `rg-vb` on the clip, "120% · +2 st". **Failed**: `rg-vb bad` "Stretch failed", the
  reason on hover. Inspector Clip tab rows Stretch "120% · +2.0 st" and Formants.

## Sidechain (XR9, XR10)

- **Key row** `sc-key` in the Comp popup, above GR: "KEY" (mono 9px caps `t2`), then a `c sm` chip with the source
  ("Kick ▾", `on` when keyed; "Itself ▾" when not). Its menu: Itself, tracks, groups; the strip itself greyed
  "Itself", a loop greyed "Loop".
- **GR** stays the popup's `mx-gr` bar, showing the ducking.
- **Strip**: the Comp LED row's value reads the key ("Kick") instead of the ratio; under it a 4px GR bar (`sc-gr`,
  `in` well, the reduction from the right in `#f59e0b → #f43f5e`).

## Themes

All colours are tokens (`bad`, `warn`, `a1`, `s*`, `in`) or the LevelMeter's fixed level colours; Parchment on XR12.
