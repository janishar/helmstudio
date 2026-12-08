# Plan 68 · Mixer: FX buses and groups

Owner, 2026-12-09, after buses were explained ("a second reverb, a shared delay, a group bus such as all drums into one
fader"): "okay do it". Planning only: this doc and the board [MixerBusesBoard](../mock/MixerBusesBoard.dc.html)
(BU1-BU5, dark and Parchment). No service code. Builds on [plan 64](64-mixer-candidate.md), whose decision "one aux
bus (reverb) plus master; more buses later if asked" this replaces.

**Verdict.** Two bus kinds on the mix: **FX buses** (up to 4; one effect each, Reverb or Delay; every track and group
has a send knob per FX bus) and **groups** (up to 4; tracks route their output into one; a group has a strip like a
track: inserts, fader, pan, mute, solo, sends). FX returns and groups sum into the master; no nesting. Today's reverb
becomes FX 1 "Reverb" on every mix. No new tool: buses are `edit_mix` ops. About **106 h**.

## Corrections from the scout

| Assumed | Found |
|---|---|
| "One aux bus" exists as a bus | It is not an object: `MixDoc.reverb_kind` plus each track's `reverb {on, send_db}`; `BuildRender` makes the bus inline (`render.go` `reverb()`), the engine one `busIn` (`mixer-engine.ts`). The bus has no fader, mute, EQ or lane. |
| A "shared delay" is a second reverb-like send | Delay is a per-track **insert** (wet/dry `mix`, lane `delay` = that mix). A shared delay needs a bus kind with the delay at 100 % wet. |
| Tracks can be routed | No routing: every track sums straight into the master (render `amix` of all outs; engine `sum`). |
| Stems keep the bus | Mode `stems`/`send` gives each track **its own copy** of the reverb bus; with groups the question is per track or per group (open point 11). |
| Lanes extend | `MixLane` is `volume, pan, reverb, delay`; `reverb` is the one send. Sends per bus need a lane per bus id, and MX5's 132 px tab row (Vol · Pan · Rev · Dly) cannot hold them: a picker chip instead (BU5). |
| Console has room | `.mx-con` is `overflow:hidden`; 6 strips plus the master fill it. Buses add up to 8 strips: the strips row scrolls, the master stays (BU1). |
| Ids | Tracks, clips and sections share one id space (`t<n>`, `c<n>`, `s<n>`); buses join it as `b<n>`. |
| Mute and solo | `Doc.Audible` (studio `doc.go`) and the engine's copy decide what plays; groups and solo-safe FX change both together. |
| New tools needed | None: `add_bus`, `route`, `send` are ops of `edit_mix` / `try_mix_edit` (catalog's MixOp copy); new menu ids in `contracts/tools/actions.json` (`bus.*`, `strip.output.*`, `strip.send.*`, `mix.add.*`, `lane.send.*`). |
| `mix_frame` covers it | Per track only; buses need their levels (`MixFrame.buses`). |

## Design

### Document (MixDoc)

```jsonc
{
  "bpm": 96,
  "buses": [                                    // new, at most 8: up to 4 fx, up to 4 group; order = strip order
    {"id": "b1", "kind": "fx", "name": "Hall", "colour": "indigo", "gain_db": -4, "mute": false,
     "effect": {"type": "reverb", "room": "hall"},          // or {"type":"delay","note":"1/4"|"time_ms",feedback,ping_pong}
     "eq": {...}, "automation": {"volume": [...]}},
    {"id": "b3", "kind": "group", "name": "Drums", "colour": "amber", "gain_db": -2, "pan": 0, "mute": false,
     "solo": false, "eq": {...}, "compressor": {...}, "delay": {...}, "limiter": {...},
     "sends": {"b1": {"on": true, "send_db": -24}}, "automation": {"volume": [...], "pan": [...], "send:b1": [...]}}
  ],
  "tracks": [{"id": "t2", "out": "b3",          // new: a group's id; absent = master
              "sends": {"b1": {"on": true, "send_db": -22}},   // replaces `reverb`
              "automation": {"volume": [...], "send:b1": [...]}, ...}],
  "master": {...}, "sections": [...]
}
```

- Removed: `MixDoc.reverb_kind`, `MixTrack.reverb`, lane `reverb`. Added: `MixDoc.buses`, `MixTrack.out`,
  `MixTrack.sends`, `MixBus`, `MixSend`, lane keys `send:<bus id>`.
- Rules: at most 4 fx and 4 group buses; `out` names a group; `sends` keys name fx buses; a group's `sends` too; no
  group into a group, no fx into anything but the master; `off` on a bus as on a track (kept, silent). Delete a
  group: its tracks go to the master; delete an fx bus: its sends and send lanes go (one undo).
- Fx effect defaults: Reverb Room (rooms and impulses as today); Delay 1/4, 35 % feedback, ping-pong off, 100 % wet.

### Signal flow

Track: clips → EQ → comp → delay insert → limiter → fader → mute/solo → pan → **out** (master or group); each send
taps **post-pan** (as today's reverb send) into its fx bus. Group: its tracks summed → EQ → comp → delay → limiter →
fader → mute/solo → pan → master; its sends tap after pan. Fx bus: its sends summed → effect (100 % wet) → EQ →
fader → mute → master. Master unchanged.

Mute and solo (open points 6, 7): a muted group silences its tracks and their sends; soloing a track keeps its group
and every fx return audible (solo-safe); soloing a group solos its tracks; fx buses have mute, no solo. Studio's
`Audible` and the engine read the same rule.

### Render (studio `api/mixer/render.go`; twin of the engine)

`g.track` returns its out label and one send label per fx bus (`asplit=n`). Then per group: `amix` its tracks' outs
→ the track chain's insert/fader/pan steps (the same functions, `g.strip`) → `asplit` for its sends. Per fx bus: `amix`
its sends → reverb (`afir` with today's impulse) or delay (today's `aecho` taps at wet 100 %) → EQ → `volume` (or its
lane) → into the master `amix`. Tail: the longest ring-out of the buses that play (unchanged cap 10 s). Stems/send:
one output per ungrouped track and per group, each with its own copy of the fx returns it feeds (open point 11).
Golden graph tests per kind plus one real-ffmpeg null test: a mix with one fx bus at the old settings renders
bit-identical to today's (migration parity).

### Live engine (`lib/mixer-engine.ts`)

`plan` gains `buses`; the single `busIn` becomes a map of fx inputs (convolver or the existing ping-pong delay
builder, then EQ, gain); groups reuse the track strip builder fed by a sum `Gain`. Fader, send and lane edits stay
graph-preserving ramps; add, delete or reroute rebuilds only the affected chain. Meters and mini spectrum per bus
strip on the same frame loop. Each new function names its ffmpeg twin, as now.

### Ops (`edit_mix`, `try_mix_edit`)

| Op | What |
|---|---|
| `bus_add {bus: {kind, name?, effect?, colour?}, after?}` | `A mix has at most 4 FX buses.` / `… 4 groups.` |
| `bus {id, set: {name, colour, gain_db, pan, mute, solo, off, effect}}` | effect merges as other effects; `pan`, `solo` group only |
| `bus_move {id, by}`, `bus_delete {id}` | delete reroutes (group) or drops sends (fx), one revision |
| `route {tracks: [id…], to: bus id \| null}` | Output; `Group selected` = `bus_add` group + `route` in one call |
| `send {from: track or group id, bus, set: {on, send_db} \| null}` | replaces op `reverb` |
| `eq`, `compressor`, `delay`, `limiter`, `automation` | `track` may be a group id; `eq` and `automation` an fx bus id; lane `send:<bus>` |
| `mix {set: {bpm}}` | `reverb_kind` gone (now `bus … effect.room`) |

Summaries in the mixer's words: `Snare → Drums`, `Vocals send to Hall −18 dB`, `New FX bus Hall (Reverb · Hall)`.

### Migration (studio migration 00091 or the next free)

Every stored doc, current and every revision: add `buses: [{id: "b<n>" first free, kind: fx, name: "Reverb",
effect: {type: reverb, room: <reverb_kind>}, gain_db: 0}]`; each track's `reverb` → `sends.<that id>`; lane `reverb`
→ `send:<that id>`; drop `reverb_kind`. Go code shared with `create_mix {doc}`, which accepts the old shape once more
(an agent's saved document) and upgrades it. Render parity test above proves nothing audible moved. A new mix starts
with the same FX 1 "Reverb" Room (open point 9).

### UI (board)

- **BU1 console**: tracks, a thin divider, bus strips (group, then fx), `+`, master pinned. Strips row scrolls
  sideways (fade at the edge). Track strip: LED rows EQ · Comp · Dly · Lim, then one LED row per fx bus (its name and
  dB), and `→ Drums` when routed. Group strip: track strip with a `GROUP` tag and tint. Fx strip: `FX n` tag, effect
  LED (`Rev Hall`, `Dly 1/4`), EQ, sources count (`4 in`), M and A only.
- **BU2 Inspector**: track adds **Output** (chip: Master, groups, New group…) and **Sends** (a knob per fx bus,
  `+ Send` opens the add menu); fx bus: Effect (Reverb | Delay, then Room | Hall | Plate or note), Return (Volume,
  EQ), Sources (who sends, dB); group: Level, Effects, Sends, Tracks chips, Ungroup. Fits 1440 × 900 with 4 sends.
- **BU3 menus** (the shared menu): `+` Add: Track, Reverb bus, Delay bus, Group (⌘G), Group selected. Fx bus:
  Rename, Colour ›, Effect ›, Mute, Automation, Turn off, Delete bus. Group: Rename, Colour ›, Select tracks, Mute,
  Solo, Automation, Turn off, Ungroup, Delete bus. Track strip adds Output › and Send to ›. Strip states: selected,
  muted, off, soloed.
- **BU4** Parchment. **BU5** automation: lane picker chip (Volume, Pan, Delay, a send per fx bus); a bus with A on
  gets a lane row under the tracks.
- Design system: ChannelStrip gains the send rows and output pill; new BusStrip (fx, group); Inspector rows Output and
  Sends; both in the artifact and `docs/design-system/` in phase 5.

### Assistant and helm mcp

No new tool. `show_mix` returns `buses`, `out`, `sends`; the catalog's MixOp gains the ops above; the `mix_edit`
card draws bus changes; `mix_frame` adds `buses[{id, level_db, audible}]`. Menu ids for `press`: `mix.add.reverb_bus`,
`mix.add.delay_bus`, `mix.add.group`, `mix.group_selected`, `bus.rename`, `bus.colour.*`, `bus.effect.*`, `bus.mute`,
`bus.solo`, `bus.automation`, `bus.select_tracks`, `bus.turn_off`, `bus.ungroup`, `bus.delete`, `strip.output.*`,
`strip.send.*`, `lane.send.<bus>`. Done means `test_mixer_e2e.py` builds a mix with two fx buses and a group through
the tools alone and renders it.

## Contracts and API

API **1.154** (or the next free when built): `MixDoc`, `MixTrack`, `MixBus`, `MixSend`, `MixLane`, `MixOp`, `MixFrame`,
`MixDiff` (buses by id); `contracts/README.md` Mixer sections (rules, ops, render, migration note); catalog and
actions ids; `make contracts-check`, then `make gen` in studio, pipelines (catalog), web, cli.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Board (done for review), open points | 4 | |
| 1 | Contract: schemas, ops, frame, README, catalog, actions ids | 10 | Breaking shape: every client regenerates together |
| 2 | Studio: rules, ops, diff, summaries, `Audible`, migration of docs and revisions, tests | 18 | Revisions migrated in one pass; a restore of an old revision must still load |
| 3 | Render: groups, fx buses, sends, tails, stems per output; golden + real-ffmpeg parity test | 16 | Old mixes must render bit-identical |
| 4 | Live engine: bus map, group chains, sends, lanes, meters | 18 | CPU with 16 tracks + 8 buses (two convolvers per reverb bus) |
| 5 | Page: bus strips, scroll, `+` menu, Inspector Output/Sends/bus panels, menus, lane picker and bus lanes, design system | 26 | 900 px height with 4 send rows on a strip |
| 6 | Assistant + helm mcp: card, e2e contract test; touched contract tests; full `make test` once | 14 | |
| | **Total** | **~106** | |

## Open points (defaults recommended)

1. **How many buses.** **4 fx + 4 groups** · 8 of any kind. Same cost.
2. **Fx effects.** **Reverb (Room, Hall, Plate) and Delay** · plus Chorus (+10 h: Tone's chorus and ffmpeg `chorus`
   are not twins; both need our own modulated delay).
3. **Send tap.** **Post-fader only** (today's) · a pre/post switch per send (+4 h; a pre send ignores fader and lane).
4. **Fx return EQ.** **Yes, the 3-band EQ** (cuts reverb mud; reuses EQ) · none.
5. **Nesting.** **No group into a group**; groups send to fx buses · nested groups (+8 h, cycle rules).
6. **Group mute.** **Silences its tracks and their sends** (no reverb tail left behind) · DAW style: output only.
7. **Solo.** **Fx returns solo-safe, a group's solo solos its tracks, fx buses no solo** · solo on fx buses (+3 h).
8. **Track delay insert.** **Keep it** beside the Delay bus · retire it into buses (+6 h migration).
9. **A new mix.** **Starts with FX 1 "Reverb" Room** (Rev keeps working as today) · no buses until added.
10. **Migration.** **One pass over docs and revisions** (one shape everywhere) · upgrade on read (two shapes in the DB).
11. **Stems and Send.** **One file per group and per ungrouped track**, fx returns in each · per track through its
    group (+2 h; both behind a `by` field later if wanted). Fewer files also keeps Send under the 8 audio tracks cap.
12. **Console fit.** **Tracks and buses scroll together, master pinned** · buses pinned too (no room past 3).
13. **Bus automation.** **Volume, a group's pan and sends** · plus effect parameters (room, delay time: no; later).
14. **Send rows on a strip.** **One LED row per fx bus**, two per row from 3 buses · one "Sends n" row.
15. **Release.** alpha.13 row 51 now as "Planned"; build on the owner's word after the board is approved.

## Decided by the owner

1. Buses: **4 FX + 4 groups** (owner, 2026-12-09: "Yes, 4 + 4").
2. FX effects: **Reverb (Room, Hall, Plate), Delay and Chorus** (+10 h) (owner, 2026-12-09: "Add Chorus").
3. Send tap: **a pre/post switch per send**, post by default (+4 h) (owner, 2026-12-09: "Pre/post switch").
4. FX return EQ: **yes**, and the EQ itself gets **more bands** for tracks, groups, FX buses and master (owner, 2026-12-09: "yes eq but more bands to existing eq as well"); the band count is point 4b.
4b. EQ: **8-band parametric** (each band any type: bell, low/high shelf, low/high cut, notch; frequency, gain, Q; draggable dots), existing 3-band settings carried over; ~18 h (owner, 2026-12-09: "8-band parametric").
5. Nesting: **allowed**, a group can feed another group; loops refused (+8 h) (owner, 2026-12-09: "Allow nesting").
6. Group mute: **silences its tracks and their sends** (owner, 2026-12-09: "Yes, sends too").
7. Solo: **FX returns stay audible when a track is soloed; a group's solo solos its tracks; FX buses have no solo** (owner, 2026-12-09: "Yes").
8. Track delay insert: **kept** beside the Delay bus (owner, 2026-12-09: "Keep it").
9. A new mix: **starts with FX 1 "Reverb" Room** (owner, 2026-12-09: "Yes, FX 1 Reverb").
10. Migration: **one pass over all mixes and their revisions** (owner, 2026-12-09: "Once, all mixes").
11. Stems and Send: **one file per group and per ungrouped track**, FX returns in each (owner, 2026-12-09: "Per group").
12. Console fit: **tracks and buses scroll together, master pinned** (owner, 2026-12-09: "Scroll, master pinned").
13. Bus automation: **volume, a group's pan, sends, plus effect parameters** (reverb size/mix, delay time/feedback, chorus rate/depth); cost to be sized in the plan (owner, 2026-12-09: "Plus effect params").
14. Send rows: **one LED row per FX bus**, two per row from 3 buses (owner, 2026-12-09: "One row per bus").
