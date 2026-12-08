> approved 2026-12-09 (owner: "yes approved"), built in alpha.13 row 51 (plan 68; docs/mock/MixerBusesBoard.dc.html BU1, BU3, BU7)

# BusStrip

A bus's strip in the console, after the tracks and a thin divider (`bu-sep`): groups first, then FX buses, then `+`;
the strips scroll sideways (a fade at the left edge once scrolled, `bu-fade`), the master stays pinned.

## Group (`mx-st bu-grp`)

A ChannelStrip with a `GROUP` tag over its name (`bu-k`, mono 8px `t2`) and its colour's tint at the top of the card:
inserts, send rows, pan, `→ Band` when it feeds a group, S M A, fader, meter. Its ops are `bus` ops; its inserts and
sends take the group's id.

## FX bus (`mx-st bu-aux`)

`FX n` tag and name; the effect LED (`Rev Hall`, `Dly 1/4`, `Cho 0.8`: selects the bus) and EQ (opens ParametricEQ);
a spacer; its sources (`4 in`); M and A only (FX returns are solo-safe); fader, meter, dB. Colour: its own, else by
effect (Reverb `#8a6cf0`, Delay `#2f9fe0`, Chorus `#d946ef`).

## Menus (the shared ContextMenu)

- FX bus: Rename, Colour ›, Effect › (Reverb · Room, Hall, Plate; Delay · 1/4, 1/8, 1/8.; Chorus), Mute, Automation,
  Turn off, Delete bus (red).
- Group: Rename, Colour ›, Select tracks, Output › (Master, the other groups, a loop greyed `Loop`, New group), Mute,
  Solo, Automation, Turn off, Ungroup, Delete bus (red).
- `+` Add: Track › (Add from Gallery, From Create, Split stems, Empty track), Reverb bus, Delay bus, Chorus bus, Group
  (⌘G), Group selected.

## States

Selected (`sel` ring in its colour), muted (`mute`, `dimd`), off (`is-off`), soloed (S on). Lanes (A): a row under
the tracks (`mx-al bu-al`), its name and tag in its colour and a lane picker (Volume and its effect's params; a
group's Volume, Pan and sends); Time and Rate lanes draw as steps.

## Themes

Every surface a token; the bus colours fixed. Parchment (BU4) as ChannelStrip.
