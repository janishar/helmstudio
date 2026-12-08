# MixerInspector

The Mixer's Inspector, Track tab (`aside` "Inspector"; web_service components/mixer/inspector.tsx; board
docs/mock/MixerBoard.dc.html MX1, MX7 Parchment). Rows are `.zrw` (44px, `s2`, 12px corners, 13px), in three groups
under small heads `mx-ih` (12px 600, 0.04em, `t2`, as Settings' `sub`): **Level**, **Effects**, **Automation**.

- Each row leads with its icon tile `mx-ic`: 28px, 9px corners, the lucide icon (15px) in the row's colour on that
  colour at 16%. Colours are fixed like the stem colours (they read on every theme): Volume `Volume2` #6d8bff, Pan
  `MoveHorizontal` #2bb3a6, EQ `SlidersHorizontal` #e0a030, Comp `Gauge` #e0663a, Reverb `Waves` #8a6cf0, Delay `Repeat`
  #2f9fe0, Limiter `ArrowUpToLine` #e0457a, Automation `Activity` #3fbf7f.
- **Level**: Volume and Pan carry a 28px RotaryKnob in the row (drag, ↑ ↓, double-click resets) and the value in mono
  at the right (`mx-iv`, 52px): "−3.0 dB", "L12".
- **Effects** (`mx-ir`): EQ, Comp, Reverb, Delay, Limiter. Off: the name and a small switch (`mx-tgl sm`, off) only.
  On: the row `on` (`s4`), its short value in `t1` ("+2 high", "3:1", "−18", "1/8 · 35%", "−1 dB") and the switch on.
  The switch turns the effect on or off in place (on starts from its defaults); the rest of the row opens its popup.
- **Automation**: one row "Lanes" with the lanes it has ("Vol · Pan") or Off; `on` while its lane is open; a click
  opens or closes the lane.
- The Clip tab keeps plain rows: Start, Length, Level, Fade in, Fade out, then Clip ›.
- **Hide** (board MX9): the header's two icon toggles, Inspector (`PanelRight`, I) and Console (`PanelBottom`, C),
  Timeline's side panel toggle look (`s4`; open: `s5` with a 1px `a2` inset ring), also ticked items in the mix menu.
  Hidden, the tracks take the width (Inspector) or the height (Console); remembered per browser. The Inspector shows only
  once a track or clip is selected; with nothing selected it is not drawn and its toggle shows off; turning it on
  then selects the first track (owner, 2026-12-08).

> approved 2026-12-08 (owner: "better ui with icons"), built in alpha.13

## Buses (alpha.13 row 51, plan 68; MixerBusesBoard BU2, BU7)

- A track: Level (Volume, Pan, **Output**: a chip with the strip's Output menu, Master or a group), Effects (EQ with
  its band count "6 bands", Comp, Delay, Limiter), **Sends** (a row per FX bus: its icon in the bus colour, name,
  `bu-pp` Pre | Post, knob, dB; right-click the send's menu). No Automation row: the strip's A opens lanes.
- A group (header tag `Group`): the same rows, then **Tracks** (a chip per track, click to take it out; `+` adds one)
  and **Ungroup** at the foot. Its Output menu greys a group that would loop (`Loop`).
- An FX bus (header tag `FX n`): **Effect** (Reverb | Delay | Chorus; Reverb: Room | Hall | Plate, Size, Mix; Delay:
  1/4 1/8 1/8. 1/16, Time, Feedback, Ping-pong; Chorus: Rate, Depth), **Return** (Volume, EQ), **Sources** (who sends,
  their dB).
