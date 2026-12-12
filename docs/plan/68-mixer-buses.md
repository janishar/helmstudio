# Plan 68 · Mixer: FX buses and groups

Owner, 2026-12-09, after buses were explained ("a second reverb, a shared delay, a group bus such as all drums into one
fader"): "okay do it". Planning only: this doc and the board [MixerBusesBoard](../mock/MixerBusesBoard.dc.html)
(BU1-BU7, dark and Parchment; the 8-band EQ also redraws MixerBoard MX4). Owner, 2026-12-09, after the open points
were answered: "Update board first" (board redrawn for the answers, plan re-sized). Owner, 2026-12-09, on the board
(BU1-BU7, MX4) and every decided point: "yes approved"; building on `feat/mixer-buses` (see "Built"). Builds on [plan 64](64-mixer-candidate.md), whose decision "one aux
bus (reverb) plus master; more buses later if asked" this replaces.

**Verdict.** Two bus kinds on the mix: **FX buses** (up to 4; one effect each, Reverb, Delay or Chorus; every track
and group has a send knob per FX bus, pre or post fader) and **groups** (up to 4; tracks and other groups route their
output into one; a group has a strip like a track: inserts, fader, pan, mute, solo, sends; loops refused). FX returns
sum into the master. The EQ everywhere (tracks, groups, FX returns, and new on the master) becomes an **8-band
parametric**; old 3-band settings carry over. Bus lanes automate volume, a group's pan, sends and the effect's own
parameters. Today's reverb becomes FX 1 "Reverb" on every mix. No new tool: buses are `edit_mix` ops. About
**163 h** (was 106 h before the answers: +10 Chorus, +4 pre/post, +18 EQ, +8 nesting, +14 effect lanes, +3 board).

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
     "effect": {"type": "reverb", "room": "hall", "size": 1.2, "mix": 1},
     //  or {"type":"delay","note":"1/4"|"time_ms",feedback,ping_pong} or {"type":"chorus","rate_hz":0.8,"depth":0.4}
     "eq": {...}, "automation": {"volume": [...], "fx:size": [...]}},
    {"id": "b3", "kind": "group", "name": "Drums", "colour": "amber", "gain_db": -2, "pan": 0, "mute": false,
     "solo": false, "out": "b4",                // new: a group may feed a group
     "eq": {...}, "compressor": {...}, "delay": {...}, "limiter": {...},
     "sends": {"b1": {"on": true, "send_db": -24, "pre": false}},
     "automation": {"volume": [...], "pan": [...], "send:b1": [...]}}
  ],
  "tracks": [{"id": "t2", "out": "b3",          // new: a group's id; absent = master
              "sends": {"b1": {"on": true, "send_db": -22, "pre": false}},   // replaces `reverb`; pre: tap before the fader
              "eq": {"on": true, "bands": [      // 8 bands, always 8, in order; replaces low/mid/high
                {"type": "low_shelf", "hz": 120, "db": -2, "q": 0.707, "on": true},
                {"type": "bell", "hz": 1200, "db": 1, "q": 1, "on": true}, ...]},
              "automation": {"volume": [...], "send:b1": [...]}, ...}],
  "master": {"eq": {...}, ...},                 // new: the master's EQ (before its limiter)
  "sections": [...]
}
```

- Removed: `MixDoc.reverb_kind`, `MixTrack.reverb`, lane `reverb`, `MixEQ.low_*/mid_*/high_*`. Added:
  `MixDoc.buses`, `MixTrack.out`, `MixTrack.sends`, `MixBus` (with `out` on groups), `MixSend` (`pre`), `MixEQ.bands`
  (`MixEQBand`), `MixMaster.eq`, lane keys `send:<bus id>` and `fx:<param>`.
- Rules: at most 4 fx and 4 group buses; `out` names a group (a track's or a group's); a group may feed a group, but
  never itself or a group that feeds it (`Perc → Drums → Perc` is refused: `That makes a loop: Drums feeds Perc.`);
  `sends` keys name fx buses; a group's `sends` too; fx buses go only to the master; `off` on a bus as on a track
  (kept, silent). Delete a group: its tracks and groups go to its own `out`; delete an fx bus: its sends and send
  lanes go (one undo).
- Fx effect defaults: Reverb Room, Size 100 %, Mix 100 % (rooms and impulses as today); Delay 1/4, 35 % feedback,
  ping-pong off, 100 % wet; Chorus Rate 0.8 Hz, Depth 40 %, 100 % wet.
- **EQ (8 bands).** Always 8 bands, each `{type, hz, db, q, on}`; type one of `bell`, `low_shelf`, `high_shelf`,
  `low_cut`, `high_cut`, `notch` (cuts and notch ignore `db`); hz 20-20 000, db ±18 (0.5 steps), q 0.1-18. A new EQ:
  bands 1-3 Low shelf 120 Hz, Bell 1.2 kHz, High shelf 8 kHz at 0 dB (on), 4 Low cut 30 Hz, 5 Bell 250 Hz, 6 Bell
  3 kHz, 7 Notch 6 kHz, 8 High cut 18 kHz (off). Same shape on tracks, groups, fx returns and the master.
- **Effect lanes.** `fx:size`, `fx:mix` (reverb), `fx:time`, `fx:feedback` (delay), `fx:rate`, `fx:depth` (chorus) on
  fx buses; a lane key that does not fit the bus's effect is refused (`Echo is a delay: no Size lane.`); changing a
  bus's effect drops its `fx:` lanes (one undo). Time and Rate lanes step (a point holds to the next); the others ramp.

### Signal flow

Track: clips → EQ → comp → delay insert → limiter → fader → mute/solo → pan → **out** (master or group); each post
send taps **post-pan** (as today's reverb send) into its fx bus; a **pre** send taps after the limiter, before fader,
lane and pan (mute still silences it). Group: its tracks and child groups summed → EQ → comp → delay → limiter →
fader → mute/solo → pan → its `out` (master or a parent group); sends as a track's. Fx bus: its sends summed →
effect (Mix: wet against its own input) → EQ → fader → mute → master. Master: sum → **EQ** (new) → gain → limiter.

Mute and solo (open points 6, 7): a muted group silences everything under it (tracks, child groups, their sends);
soloing a track keeps its chain of groups and every fx return audible (solo-safe); soloing a group solos everything
under it; fx buses have mute, no solo. Studio's `Audible` and the engine read the same rule, walking `out` upward.

### Render (studio `api/mixer/render.go`; twin of the engine)

`g.track` returns its out label and one send label per fx bus (`asplit=n`; a pre send splits after the limiter).
Groups render in dependency order (children before parents, a topological sort of `out`): `amix` its inputs → the
track chain's insert/fader/pan steps (the same functions, `g.strip`) → `asplit` for its sends and its `out`. Per fx
bus: `amix` its sends → the effect → EQ → `volume` (or its lane) → into the master `amix`.

- **EQ**: one biquad per band that is on (and not a 0 dB bell or shelf): `equalizer` (bell), `lowshelf`, `highshelf`,
  `highpass` / `lowpass` (`p=2`), `bandreject` (notch), each `f=<hz>:t=q:w=<q>`, gains `g=<db>`. All RBJ, as Web
  Audio's BiquadFilterNode; shelves at Q 0.707 equal today's `t=s:w=1`, so migrated EQs render bit-identical.
- **Reverb**: `afir` with the room's impulse; Size blends the room's short (×0.5) and long (×1.5) tail impulses
  (two `afir`, a `volume` lane each, gains `1-s` and `s`); Mix is `afir`'s `dry`/`wet` (a lane: `volume` expressions on
  a dry and a wet branch).
- **Delay**: today's `aecho` taps at wet 100 %; with a Time or Feedback lane the taps become `adelay` + `volume` per tap
  (Time steps with `asendcmd` at each point; Feedback ramps each tap's `volume` as `fb^n`).
- **Chorus** (new): one wet voice per channel, `adelay=20ms` → `vibrato=f=<rate>:d=<depth>` (a wet-only modulated
  delay), the right channel's LFO half a cycle later (`asplit`, `join`); Rate/Depth lanes step: the bus is cut at each
  point (`atrim`) and joined with 10 ms `acrossfade`.

Tail: the longest ring-out of the buses that play (unchanged cap 10 s). Stems/send: one output per ungrouped track
and per top-level group (child groups inside their parent's file), each with its own copy of the fx returns it feeds
(open point 11). Golden graph tests per kind plus real-ffmpeg null tests: a migrated mix (one fx bus, 3-band EQs as
bands 1-3) renders bit-identical to today's; chorus within −40 dB of the engine's (LFO phase).

### Live engine (`lib/mixer-engine.ts`)

`plan` gains `buses`; the single `busIn` becomes a map of fx inputs (convolver pair for Size, the existing ping-pong
delay builder, or the chorus: a `DelayNode` per channel whose `delayTime` an `OscillatorNode` × depth `Gain` drives,
the same law as `vibrato`), then EQ, gain; groups reuse the track strip builder fed by a sum `Gain`, wired in the
render's order. A pre send taps a `Gain` after the limiter. EQ: 8 `BiquadFilterNode`s per strip (`peaking`,
`highpass`, `lowpass`, `notch`; Web Audio's cut Q is in dB: `20·log10(q)`); shelves ignore Q in Web Audio, so a shelf
is an `IIRFilterNode` with the RBJ coefficients, swapped with a 20 ms crossfade on edit (EQ has no lane). Off bands
are left out of the chain. Fader, send and lane edits stay graph-preserving ramps (Time and Rate:
`setValueAtTime` steps); add, delete or reroute rebuilds only the affected chain. Meters and mini spectrum per bus
strip on the same frame loop. Each new function names its ffmpeg twin, as now. CPU budget: 16 tracks + 8 buses +
master at 8 bands is 200 biquads plus two convolvers per reverb bus; measured in phase 4 (drop bands that are off).

### Ops (`edit_mix`, `try_mix_edit`)

| Op | What |
|---|---|
| `bus_add {bus: {kind, name?, effect?, colour?}, after?}` | `A mix has at most 4 FX buses.` / `… 4 groups.` |
| `bus {id, set: {name, colour, gain_db, pan, mute, solo, off, effect}}` | effect merges as other effects (`{type: chorus, rate_hz, depth}`); `pan`, `solo` group only |
| `bus_move {id, by}`, `bus_delete {id}` | delete reroutes (group) or drops sends (fx), one revision |
| `route {tracks: [id…], to: bus id \| null}` | Output; `tracks` may hold groups; a loop is refused; `Group selected` = `bus_add` group + `route` in one call |
| `send {from: track or group id, bus, set: {on, send_db, pre} \| null}` | replaces op `reverb` |
| `eq {track, set: {on}, band?: 1-8, band_set?: {type, hz, db, q, on}}` | `track` a track, group, fx bus id or `master`; `reset: true` back to the new-EQ bands |
| `compressor`, `delay`, `limiter`, `automation` | `track` may be a group id; `automation` an fx bus id; lanes `send:<bus>`, `fx:<param>` |
| `mix {set: {bpm}}` | `reverb_kind` gone (now `bus … effect.room`) |

Summaries in the mixer's words: `Snare → Drums`, `Drums → Band`, `Vocals send to Hall −18 dB`, `Snare send to Echo
pre-fader`, `New FX bus Wide (Chorus)`, `Vocals EQ band 5 Bell 350 Hz −3 dB`.

### Migration (studio migration 00091 or the next free)

Every stored doc, current and every revision: add `buses: [{id: "b<n>" first free, kind: fx, name: "Reverb",
effect: {type: reverb, room: <reverb_kind>}, gain_db: 0}]`; each track's `reverb` → `sends.<that id>`; lane `reverb`
→ `send:<that id>`; drop `reverb_kind`. **EQ, in the same pass**, every track's `eq {on, low_hz, low_db, mid_hz,
mid_db, high_hz, high_db}` → `bands`: 1 Low shelf `low_hz`/`low_db` Q 0.707, 2 Bell `mid_hz`/`mid_db` Q 1, 3 High shelf
`high_hz`/`high_db` Q 0.707 (all on; today's filters exactly: shelves slope 1 = Q 0.707, the peak Q 1), 4-8 the new-EQ
defaults, off; `on` kept. Go code shared with `create_mix {doc}`, which accepts the old shape once more (an agent's
saved document) and upgrades it. Render parity test above proves nothing audible moved. A new mix starts with the
same FX 1 "Reverb" Room (open point 9).

### UI (board)

- **BU1 console**: tracks, a thin divider, bus strips (groups, then fx), `+`, master pinned. Strips row scrolls
  sideways (fade at the edge). Track strip: LED rows EQ · Comp · Dly · Lim, then the send rows: one row per fx bus
  (name and dB) up to 2 buses, two per row from 3 (name only, dB on hover); a **pre** send's LED is a hollow ring;
  `→ Drums` when routed. Group strip: track strip with a `GROUP` tag and tint, `→ Band` when it feeds a group. Fx
  strip: `FX n` tag, effect LED (`Rev Hall`, `Dly 1/4`, `Cho 0.8`), EQ, sources count (`4 in`), M and A only. Master
  gains an EQ switch beside Limiter (its chip opens the EQ popup).
- **BU2 Inspector**: track: **Output** (chip: Master, groups, New group…) and **Sends** (a row per fx bus: Pre | Post,
  knob, dB); fx bus: Effect (Reverb | Delay | Chorus; Reverb: Room | Hall | Plate, Size, Mix; Delay: note or ms,
  Feedback; Chorus: Rate, Depth), Return (Volume, EQ), Sources (who sends, dB); group: Level (with Output), Effects,
  Sends, Tracks chips, Ungroup. Fits 1440 × 900 with 4 sends.
- **BU3 menus** (the shared menu): `+` Add: Track, Reverb bus, Delay bus, Chorus bus, Group (⌘G), Group selected.
  Fx bus: Rename, Colour ›, Effect › (adds Chorus), Mute, Automation, Turn off, Delete bus. Group: Rename, Colour ›,
  Select tracks, Output ›, Mute, Solo, Automation, Turn off, Ungroup, Delete bus. Track strip adds Output › and Send
  to › (adds New chorus bus). A send (right-click its LED row or Inspector row): Post-fader, Pre-fader, Automation,
  Turn off. Strip states: selected, muted, off, soloed.
- **BU4** Parchment. **BU5** automation: a track's lane picker (Volume, Pan, Delay, a send per fx bus); a bus with A
  on gets a lane row under the tracks, its picker Volume plus its effect's params (Reverb: Size, Mix; Delay: Time,
  Feedback; Chorus: Rate, Depth; a group: Volume, Pan, sends). Time and Rate lanes draw as steps.
- **BU6 EQ** (ParametricEQ, 366 px, fits one popup; MixerBoard MX4 redrawn to match): curve over 20 Hz-20 kHz and
  ±18 dB, 8 numbered dots in fixed band colours (off: hollow), the selected band's area tinted; a row of 8 band tiles
  (number and type glyph); the selected band: number, type chip (Bell, Low shelf, High shelf, Low cut, High cut,
  Notch), its switch, knobs Freq, Gain (greyed for cuts and notch), Q. Dot (EQ Eight's gestures, see EQ reference): drag ↕ dB ↔ Hz (cuts and notch: ↕ Q), Alt-drag or wheel Q, double-click
  resets the band, a 12 | 48 slope chip on cuts, drag an off band turns it on; keys as today's EQ (arrows, Shift), Tab moves bands. The same popup
  opens from a track, a group, an fx bus's return and the master. Old 3 bands shown beside their migrated form.
- **BU7 nesting**: group strips show `→ <group>`; a group's Output picker lists Master and the other groups, the one
  that would loop greyed with `Loop`.
- Design system: ChannelStrip gains the send rows (pre ring) and output pill; new BusStrip (fx, group) and
  ParametricEQ (board, not built: docs/design-system/components/ParametricEQ); Inspector rows Output and Sends (Pre |
  Post); MasterStrip's EQ switch; built into the artifact and `docs/design-system/` in phase 5.

### Assistant and helm mcp

No new tool. `show_mix` returns `buses`, `out`, `sends`; the catalog's MixOp gains the ops above; the `mix_edit`
card draws bus changes; `mix_frame` adds `buses[{id, level_db, audible}]`. Menu ids for `press`: `mix.add.reverb_bus`,
`mix.add.delay_bus`, `mix.add.chorus_bus`, `mix.add.group`, `send.pre`, `send.post`, `bus.output.*`, `eq.band.type.*`, `mix.group_selected`, `bus.rename`, `bus.colour.*`, `bus.effect.*`, `bus.mute`,
`bus.solo`, `bus.automation`, `bus.select_tracks`, `bus.turn_off`, `bus.ungroup`, `bus.delete`, `strip.output.*`,
`strip.send.*`, `lane.send.<bus>`. Done means `test_mixer_e2e.py` builds a mix with two fx buses and a group through
the tools alone (a chorus bus, a pre send, a nested group, an 8-band EQ edit, a Size lane) and renders it.

## Contracts and API

API **1.154** (or the next free when built): `MixDoc`, `MixTrack`, `MixBus`, `MixSend`, `MixEQ`, `MixEQBand`,
`MixMaster`, `MixLane`, `MixOp`, `MixFrame`, `MixDiff` (buses by id); `contracts/README.md` Mixer sections (rules, ops, render, migration note); catalog and
actions ids; `make contracts-check`, then `make gen` in studio, pipelines (catalog), web, cli.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Board (BU1-BU7 and MX4 redrawn for the answers), open points | 7 | |
| 1 | Contract: schemas (buses, nesting, pre, chorus, 8-band EQ, master EQ, `fx:` lanes), ops, frame, README, catalog, actions ids | 13 | Breaking shape: every client regenerates together |
| 2 | Studio: rules (loops, lane keys per effect), ops, diff, summaries, `Audible` up the group chain, migration of docs and revisions (buses and EQ in one pass), tests | 26 | Revisions migrated in one pass; a restore of an old revision must still load |
| 3 | Render: groups in dependency order, fx buses, pre/post taps, chorus, 8 biquads, Size/Mix/Time/Feedback/Rate/Depth lanes, tails, stems per output; golden + real-ffmpeg parity tests | 29 | Old mixes must render bit-identical; stepped chorus lanes must not click |
| 4 | Live engine: bus map, nested group chains, pre taps, chorus, 8-band EQ (IIR shelves), effect lanes, meters | 34 | CPU with 16 tracks + 8 buses + master at 8 bands; shelf swap without clicks |
| 5 | Page: bus strips, scroll, `+` menu, Inspector Output/Sends (Pre/Post)/bus panels, ParametricEQ popup (dots, tiles, type picker, keys), master EQ, menus, lane pickers and bus lanes (steps), design system | 40 | 900 px height with 4 send rows on a strip; dot dragging on a log axis |
| 6 | Assistant + helm mcp: card, e2e contract test; touched contract tests; full `make test` once | 14 | |
| | **Total** | **~163** | |

## EQ reference (copied, not invented)

Owner, 2026-12-09: "copy 8 band idea from else where don't invent". Maths from the RBJ cookbook; band model and
gestures from Ableton EQ Eight. Fetched 2026-12-09; only facts the pages state.

**Maths (live = render).** One RBJ biquad per band. Sources: [Audio EQ Cookbook](https://www.musicdsp.org/files/Audio-EQ-Cookbook.txt)
(cited by ffmpeg's `af_biquads.c`: "2-pole filters designed by Robert Bristow-Johnson"), [W3C Web Audio, BiquadFilterNode](https://webaudio.github.io/web-audio-api/#BiquadFilterNode)
("inspired by formulas found in the Audio EQ Cookbook"; section "Filters Characteristics" gives the coefficients),
ffmpeg [equalizer, lowshelf, highshelf, highpass, lowpass, bandreject](https://ffmpeg.org/ffmpeg-filters.html).

| Band type | Web Audio `type` | ffmpeg | freq | gain | Q |
|---|---|---|---|---|---|
| bell | `peaking` | `equalizer` | `frequency` = `f` | `gain` = `g` (dB; A = 10^(G/40)) | linear; `t=q:w=Q` |
| low shelf | `lowshelf` | `lowshelf` | same | same | Web Audio ignores Q (fixed slope S = 1, i.e. Q 0.707); ffmpeg `t=q:w=Q`, so a Q other than 0.707 needs our own RBJ biquad live (the `IIRFilterNode` already planned) |
| high shelf | `highshelf` | `highshelf` | same | same | same |
| low cut | `highpass` | `highpass:p=2` | same | none | Web Audio Q is **dB** (`Q_dB = 20·log10(Q)`); ffmpeg `t=q:w=Q` linear (default 0.707 Butterworth) |
| high cut | `lowpass` | `lowpass:p=2` | same | none | same as low cut |
| notch | `notch` | `bandreject` | same | none | linear; `t=q:w=Q` |

Rule: every band renders with `t=q` and the same Q number the dot shows; the engine converts only the cut Q to dB.

**Band model (Ableton EQ Eight, [manual: EQ Eight](https://www.ableton.com/en/manual/live-audio-effect-reference/)).**
- Up to 8 bands; each has its own on/off switch under its type chooser; unused bands off to save CPU.
- Types: low cut (12 or 48 dB/oct), low shelf, peak, notch, high shelf, high cut (12 or 48 dB/oct).
- Drag a dot: horizontal = frequency, vertical = gain. Alt/Option + drag = Q. Low cut, notch, high cut have no gain,
  so vertical drag changes Q there. Arrow keys also move dots; drag-enclose edits several dots together.
- Click near a band's number to select it; Freq, Gain, Q dials (or typed values) edit the selected band.
- Extras it has: Adaptive Q, audition (hold a dot to hear only that band), Scale, Stereo / L-R / M-S modes, output
  Gain, spectrum Analyze, 2x oversampling.
- A second reference, [LSP Parametric Equalizer x8](https://lsp-plug.in/?page=manuals&section=para_equalizer_x8_mono):
  per filter type, Freq, Gain (disabled for low/high pass and notch), Q, mute and solo; filter types Bell, Hi-pass,
  Hi-shelf, Lo-pass, Lo-shelf, Notch (plus others); its APO mode is "textbook" biquads; double-click on the graph
  adds a band by frequency (below 20 Hz Hi-pass Q 0.5, 20-50 Hz Lo-shelf, 50 Hz-5 kHz Bell Q 2, 5-15 kHz Hi-shelf, above
  15 kHz Lo-pass).
- Not in the Ableton manual (so not copied): default band types and frequencies, ranges of freq, gain and Q,
  double-click reset, any 3-band mapping (EQ Three is a separate device there).

**Where our board differs, and the call** (default: follow the reference; owner decided none of these).
1. Cut slope: reference 12 or 48 dB/oct; ours 12 only (`p=2`). **Follow:** a `slope` 12 | 48 chip on cut bands (48 = 4
   biquads in series, Butterworth Qs); +3 h, adds `slope` to `MixEQBand`. Owner to confirm size; migration is unaffected (12).
2. Cut bands, vertical drag: reference = Q; ours greys the gain only. **Follow:** vertical drag = Q on cuts and notch.
3. Q gesture: reference Alt/Option + drag; ours wheel only. **Follow:** both (wheel stays, Alt-drag added).
4. Multi-select drag-enclose: not on our board. **Skip** for now (list item, not in the 163 h).
5. Adaptive Q, audition, analyser, M/S, oversampling: not on our board. **Skip**: Adaptive Q would break live = render
   parity; the others are not asked for.
6. Double-click reset a band: ours; not in the Ableton manual (LSP double-click adds a band). **Keep ours**: bands are
   fixed at 8, so a reset is the useful meaning.
7. Default bands (new EQ), ranges (hz 20-20 000, db ±18, q 0.1-18) and the 3-band to 8-band map: ours, no manual
   gives them. **Keep**; the map is forced by the bit-identical migration test, the ranges are plain DAW values.
8. Band types: ours has the reference's six; ours order in the picker follows the reference list above.

## Open points (asked 2026-12-09; answered below)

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
13. Bus automation: **volume, a group's pan, sends, plus effect parameters** (reverb size/mix, delay time/feedback, chorus rate/depth); sized at +14 h (Render, Live engine) (owner, 2026-12-09: "Plus effect params").
14. Send rows: **one LED row per FX bus**, two per row from 3 buses (owner, 2026-12-09: "One row per bus").
4c. Cut slope: **12 | 48 dB/oct per cut band**, as EQ Eight (+3 h; `slope` on the band; 48 = four cascaded 12 dB biquads live and in render). Owner, 2026-12-09: "make your choice"; chosen to follow the reference.

## Built

Branch `feat/mixer-buses` (from alpha.11's tip 18c447a8). Phases 1 and 2 done, with the render's part of phase 3
(groups, FX buses, pre/post, chorus, 8 biquads) so old mixes render the same; the Assistant and helm mcp reach the
ops through the catalog. Phase 3 finished on `feat/mixer-buses-render` (cut from it): the `fx:` lanes (calls 16,
17). Phases 4 and 5 on `feat/mixer-buses-web` (cut from it): the live engine and the page (calls 18-29). Open:
phase 6's card drawing and the full `make test`.

Calls made while building (owner: "Your own decisions are accepted"):

1. **API 1.158** (built as 1.156; renumbered at the alpha.11 merge: 1.154 Send to Magic, 1.155 and 1.156 plan 66, 1.157 Lego on the XL base). Migration
   **00092** (00091 is plan 66's `mix_regens`), a Go migration so the shape has one writer (`mixer.Upgrade`, the
   code `create_mix {doc}` uses for an old-shape document).
2. **Percent units** throughout, as the track delay: Size 50-200 % and Mix 0-100 % (reverb), Feedback 0-95 %, Depth
   0-100 %; the plan's fractions (`size: 1.2`, `mix: 1`) dropped.
3. **Size** scales the room's decay (100 % = today's room), not a blend of two impulses: one `afir`, and at 100 % the
   graph is the old one byte for byte.
4. **Reverb Mix** below 100 % is a dry/wet pair around `afir` (its own `dry`/`wet` options are gains, not a mix).
5. **Chorus** render: per channel `adelay 20 ms` → `vibrato`; the right voice is padded by half an LFO period and
   trimmed after, so its LFO runs half a cycle on with the signal in place.
6. **Delay bus** has no mix (100 % wet), defaults 1/4, 35 %, ping-pong off; its tail counts as the track delay's.
7. **EQ**: a shelf at Q 0.707 renders as `t=s:w=1` (the old slope 1), any other Q as `t=q`; the new band 7 notch
   starts at Q 4; a 0 dB bell or shelf renders nothing (as before). The master's EQ sits on the sum, before its fader,
   in mix and master (plan's order).
8. **Names**: an FX bus is named by its effect (`Reverb`, `Delay`, `Chorus`), a group `Group <n>`; `master` is a
   reserved id (the eq op's master).
9. **Group fields on an FX bus** (pan, solo, out, comp, delay, limiter, sends) are refused, and an effect on a group;
   `bus {set: {pan}}` on an FX bus: `a group's, not an FX bus's`.
10. **Sends**: `send … set: null` takes the send off but keeps its lane (harmless: a lane plays only with its send);
    `bus_delete` of an FX bus drops both. Pre taps after the limiter, so a pre send also skips the volume lane.
11. **Solo**: a soloed group counts as "any soloed"; a muted or off group silences its tracks and their sends;
    `Rendered` in stems and send ignores solo, as before.
12. **Stems** order: first appearance in track order, an ungrouped track by its id, a group by its id and name.
13. **Labels**: the first FX bus that plays keeps `ir`, `bus`, `rev`; the rest `ir1`, `rev1` …; track post sends
    `r`/`v`, then `r1`/`v1`; pre sends `k0`/`h0`; groups `g<bus index>`.
14. **Not yet rendered** on `feat/mixer-buses`: the `fx:` lanes (stored, checked per effect; another effect drops
    them). Rendered on `feat/mixer-buses-render` (16).
15. **Web**: `make gen` run there too; the page and engine still read the old shape (55 type errors, all Mixer):
    phases 4 and 5.
16. **Effect lanes in the render** (the engine's twins in phase 4). Size: two impulses at the lane's lowest and
    highest size, blended by where the lane is between them (one when it holds one value; the engine's convolver
    pair the same). Mix: the dry/wet pair, ramped. Time: the input cut at each point, each part echoed at its time
    (earlier echoes keep theirs). Feedback: a tap each (`adelay` + `volume`), echo n at feedback(t)^n, as many taps
    as the lane's highest rings. Rate and Depth: the chorus cut at their points and every 0.25 s along a Depth ramp
    (at most 40 cuts a ramp), each part at its middle's values, the LFO's phase carried across, 10 ms crossfades.
    The tail counts a lane's highest Size, Time and Feedback.
17. **Lane parity** before the engine exists: a lane holding one value nulls against the effect's own value through
    real ffmpeg (chorus, delay, reverb, within -60 dB); the moving lanes run through ffmpeg in `TestRenderRuns`; the
    contract e2e renders its Size lane through the runner.
18. **Engine graph** (`lib/mixer-engine.ts`): `planOf` gives tracks, groups and FX buses; a strip's mute sits after
    its inserts, before the fader, so a pre send (tapped there) is silent with its strip as in the render; post sends
    tap after the pan; a group's input is a sum its tracks and child groups feed, its output its parent's input or the
    master's sum. FX bus: its sends summed → effect → EQ → fader → mute → the master's sum. Master: sum → EQ → gain.
19. **EQ live**: bells, notches and cuts are BiquadFilterNodes (a cut's Q in dB, `20·log10(q)`), shelves IIRFilterNodes
    from the same `rbj` the curve draws (a shelf at Q 0.707 is Q 1/√2, ffmpeg's slope 1); a shelf's coefficients
    change by a new IIR node faded in over 20 ms. Only bands that are on are built; a band turned on or off, or a
    type change, builds the graph again (a click, not a drag).
20. **Reverb live**: a dry/wet pair around a convolver on the room's impulse at its size (decay × size); a Size lane
    builds two convolvers at the lane's lowest and highest size, blended by where the lane is between them (the
    render's law); a room or size change swaps the convolver with a 20 ms crossfade (Tone's own swap loses
    `normalize: false`). Impulses are kept per room and size (at most 24).
21. **Delay bus live**: at full wet; a feedback line (the same sum as the render's taps to −60 dB); a Time lane: a
    line per distinct time the lane steps to, each fed only while the lane is at its time (earlier echoes keep
    theirs); a Feedback lane: taps (a cascade of DelayNodes, tap k × feedback(t)^k), as many as the lane's highest
    feedback rings. ponytail: a Time lane with many distinct values builds that many lines.
22. **Chorus live**: vibrato's own law (B = 5 ms at 48 kHz): delay = 20 ms + (B − d·(B−1)/2 + d·(B−1)/2·cos θ), a
    cosine LFO per bus (a PeriodicWave started at the mix time's phase, the Rate lane's steps integrated), the right
    channel's amplitude negated (half a cycle on). Open: ffmpeg rounds the LFO period to whole samples; the engine
    does not (open point 2 of the render).
23. **Lanes live**: Time and Rate step (`setValueAtTime`), the others ramp; dB and Feedback lanes get 8 corners a
    segment. A Depth lane ramps continuously (the render cuts it every 0.25 s).
24. **Console** (BU1): tracks, a divider, groups, FX buses, `+`, the master pinned; the strips row scrolls with a fade
    at its left once scrolled. Track and group strips lose Rev (EQ Comp Dly Lim); send rows click a send on or off
    (a new one −18 dB post) and right-click its menu; the output pill shows only once the mix has a group.
25. **Add menu** (BU3): its Track item is a submenu holding the four track adds (Add from Gallery, From Create, Split
    stems, Empty track), new menu id `mix.add.track` (contracts/tools/actions.json); ⌘G now adds a group (the board's
    Group ⌘G), no longer Add from Gallery.
26. **Group strip** = the track strip with `bus` ops; **Ungroup** and **Delete bus** are both `bus_delete` (its tracks
    and groups go to its own out); Ungroup is not red (no delete card), Delete bus is.
27. **Inspector** (BU2): no Automation row (the board has none; the strip's A opens lanes). The FX bus panel's Delay
    shows 1/4 1/8 1/8. 1/16, Time (ms, unsyncs), Feedback and Ping-pong (the board draws Reverb and Chorus only).
    A group's Tracks chip takes a track out (to the group's own out); `+` adds one.
28. **Lanes on the page** (BU5): several lanes open at once (`lanes` by strip); a track's under it, a bus's under the
    tracks; the picker is a chip with the shared menu (lane, Clear, Hide); A opens the strip's first lane with
    points, else Volume. A group's picker has no Delay lane (the board's), though studio takes one.
29. **Old shape**: a studio before API 1.158 answers no `buses`; the page reads none rather than failing.
30. **Review fixes**: a delay bus's Time lane holds at most 16 points (`MaxTimePoints`: one echo line per point, live
    and in the render); post sends after the first are `<p>rs1`, `<p>rs2` … (a 3rd was `<p>r2`, pan's own label; the first stays `<p>r`, so old mixes render the same bytes); Upgrade renames an
    old track, clip or section id `master` (the master strip's id from 1.158) to a fresh one; a solo under a muted or
    off group no longer counts as soloing (studio and page); mix_frame's track level adds its groups' faders.
31. **Left as is** (review nits): turning an EQ band on or off, or changing its type, rebuilds the live graph (a
    glitch mid-play; later: 8 bands always built, bypassed by gain); Parse runs Upgrade's map decode on every load.
32. **Merged into alpha.11** (with plan 66, Send to Magic, Lego on the XL base): API **1.158** (1.154-1.157 taken).
    New part sits in the + menu after Track › (RG6's Add + › New part), not inside it. Send to Magic's `takes` mode
    renders the stems as `send` does: an ungrouped track or a top-level group each.
33. **Not built** (alpha.11's EQ reference, landed after this branch was cut): the 12 | 48 dB/oct cut `slope`
    (point 4c), vertical drag = Q on cuts and notch, Alt-drag for Q. Cut bands are 12 dB/oct only.
    Built in alpha.16 row 1 (API 1.166): `slope` 12 | 48, 48 four biquads with the band's Q on the last (the others
    0.707, owner-approved default), live and render; ↕ Q on cuts and notch, ⌥-drag Q on any band.
