# Plan 75 · YuE2: a Length cap per song

[← Plan index](../README.md)

Owner, 2026-12-10: "the cap is in code or in command as well", "yes add it"; 2026-12-11: "YuE2 Length cap per song
this plan". alpha.15 row 5. Planning only: this doc, its index row and the release row. No code, no board drawn yet.

**Status:** Planned, 2026-12-11.

**Verdict.** One optional float param on YuE2's existing Compose node, `compose.seconds` (label Length, Auto = 0),
shaped like MiniMax Music 3's and ACE-Step's Length. Set, it lowers the song-token cap for that run to
`seconds × 25` (never above today's 18,500); Auto keeps today's cap (about 12:20). Create shows it as a Length chip
on YuE2's row (the existing Length popup), and `helm run -p compose.seconds=390`, helm mcp `run_workflow` and the
Assistant get it from the node schema with no code. No new route, no new contract shape, no refusal rule. About
**12 h**.

## 1. Today

| What | Where | Fact |
|---|---|---|
| The cap | `runner_service/packs/yue2/model.yaml:64` | `sampling: {abc: {max_tokens: 5500}, semantic: {max_tokens: 18500}}`; 18,500 at 25 tokens a second = 740 s (12:20). Upstream's 4,096 / 9,000 cut at 6:00 (owner, 2026-12-09: "use maximum limits as tested") |
| Where it is read | `torch.py` `generation_config` (:145), `compose` (:323-325) | `cap = config.semantic.max_tokens`; the semantic pass runs with `config.semantic`. The plan pass already narrows its own config: `replace(config.abc, max_tokens=budget)` (:318) |
| Progress | `torch.py` `song_tokens` (:129) | estimate only, clamped to 200..cap |
| Plan room | `torch.py` `plan_budget` (:154) | `room = 24,576 − prefix − config.semantic.max_tokens`; under the need: "Lyrics too long for YuE2" |
| A cut | `torch.py` `_tokens` (:266-277), GOTCHAS.md:20 | the take is still made; the runner logs `<node>: cut at cap (semantic, N tokens)` |
| Compose params | model.yaml compose | lyrics, instrumental, plan, guidance. Help: "A plan over 5,500 tokens or a song over about 12 minutes is cut there"; lyrics: "The lyrics set the length" |
| Create | `workflows/yue2.json` | `studio.quick [compose.instrumental, compose.plan, seed.seed]`; `standard` has no `length`. So Create greys Length on YuE2 ("Not on YuE2", `create.tsx:1401-1425`) |
| The chip | `web_service/components/create/form.tsx:1511-1560` | the Slider popup formats a float named exactly `seconds` as "N s" under 60, a clock above ("6:30"), and Auto from `auto: true` (0) |
| helm run | `cli/run.go:77-130` | `-p node.param=value` typed by the node schema: no CLI change |
| helm mcp | `cli/mcp_create.go:315-410` | `run_workflow` inputs are `node.param` keys: no change |
| Muffling | `plugins/long-songs/SKILL.md:15-17` | past about 6 to 6.5 min the words turn muffled; a few lines at the max cap run on with music after the words end. Not in GOTCHAS.md or assistant.md |
| Models | `minimax_music3/model.yaml:49-56` | `seconds: {type: float, label: Length, default: 0, auto: true, min: 10, max: 300, step: 1}`; ACE-Step the same shape (max 600) |

## 2. Design

### The param (contracts first: registry data)

On YuE2's Compose node (`yue2/compose`, used by `yue2`, `yue2-cover`, `yue2-score`):

```yaml
seconds: {type: float, label: Length, default: 0, auto: true, min: 30, max: 740, step: 10,
          help: "The longest the song may run; it is cut there. Auto: up to about 12 minutes, the words set it. Words muffle past about 6:30."}
```

- 0 = Auto = today (18,500 tokens). Contracts already allow 0 below `min` for `auto: true` (contracts/README.md:2600).
- Set: the run's song cap is `min(round(seconds × 25), 18,500)`; 390 s (6:30) = 9,750 tokens, 360 s = 9,000.
- The name `seconds` is load-bearing: the web Slider's clock format and Magic's `length` key read it.
- A Length shorter than the words cuts the song there (the take is kept, as any cut today). No refusal rule.

### Runner (`torch.py`)

At the top of `compose`, one line narrows the config, then everything below uses it as today:

```python
config = with_length(generation_config(model), params.get("seconds") or 0)
# with_length: replace(config, semantic=replace(config.semantic, max_tokens=min(round(s * 25), cap))) when s > 0
```

So `plan_budget` sees the lower cap too (a short Length leaves the plan more room: no new refusals, fewer "Lyrics too
long"), `song_tokens` gets the lower cap (progress right), and the semantic pass stops there.

### Create

- `yue2.json` `studio.quick`: `[compose.instrumental, compose.plan, compose.seconds, seed.seed]`. The greyed
  "Length · Not on YuE2" becomes a real chip with the existing Length popup (Auto switch, slider 0:30 to 12:20, step
  10 s). No web code.
- `yue2-cover.json`: not in its quick row (default, open point 2); the node carries the param, so helm run and helm mcp
  can still set it.
- Magic (`standard.length`): not added (open point 3); Magic keeps Length greyed on YuE2.
- Fits one screen: one more chip in the row, no new dialog.

### Assistant, helm run, helm mcp

All three read the node schema, so the param is there with no code. They learn it from the guides:

- `assistant.md`: "Length: no Length field…" (:20) becomes the Length line (Auto up to 12:20; set it to stop a song
  past its words; under 6:30 keeps the words clear); :8 drops "Length" from the missing fields; the pitfall at :69
  becomes "a take ends at its Length or near 12:20: it was cut".
- A `recipes:` entry is not added (open point 4).
- `plugins/long-songs/SKILL.md`: each part runs with `compose.seconds` at most 390.
- `helm run` help: no change; an example line in the YuE2 section of the CLI docs (`helm run yue2 -p compose.seconds=390`).

## 3. Work

### W1. Contract and pack data (≈ 2 h)

- model.yaml: the `seconds` param on compose; compose help ("cut at its Length, else about 12 minutes"); lyrics help
  ("The lyrics set the length, up to Length").
- `yue2.json` quick row.
- Regenerate `contracts/fixtures/registry/yue2.nodes.valid.json`, `yue2.workflows.valid.json`,
  `yue2.models.valid.json` and `contracts/fixtures/graphs/palette.json`; contracts/README.md "YuE2 songs" (:6495): one
  line for Length. `make gen`, `make contracts-check`.

### W2. Runner (≈ 2 h)

- `torch.py`: `with_length` and its one call in `compose` (above).
- `tests/test_yue2.py`: seconds 390 → semantic 9,750; 0 → 18,500; 740 → 18,500; `plan_budget` room grows with a
  lower cap; `song_tokens` clamps to the run's cap. The golden test stays at Auto.

### W3. Board and design system (≈ 3 h, before W1-W2 build)

`docs/mock/CreateMusicSound.dc.html`:

- **Frame 8** (Music · YuE2): redraw the chip bar `YuE2 · Plan: Full · Length · ⚙` (Length on Auto); note drops
  "No Length".
- **Frames 8a, 8b**: the same bar with the Length chip (they show the row).
- **New frame 8g · Length**: the popup open on YuE2: Auto switch off, slider 0:30 to 12:20, value 6:30. Words: "Length",
  "Auto", "6:30" only.
- **Frame 8c**: note drops "No Length: the words set it".

Design system (both the artifact and `docs/design-system/`): `components/LyricsBox/README.md:21` drops "no Length";
`components/TempoKey/README.md:7` notes YuE2's Length range (0:30 to 12:20) beside MiniMax's; the Chip preview keeps
its greyed example (MiniMax's).

### W4. Web check (≈ 1 h)

No code. `web_service/tests/components/model-chip.test.tsx`: a YuE2 Length chip (Auto, and 390 → "6:30"), and the
greyed "Length" is gone on YuE2.

### W5. Guides and docs (≈ 1.5 h)

assistant.md (above), GOTCHAS.md "Caps, not a length" (+ the Length and the ~6:30 muffling), long-songs SKILL.md, plan
69 decision 1 and its "No Length field" lines get a "→ plan 75" note, the CLI docs example, the release row.

### W6. Gates and the real user test (≈ 2.5 h)

- runner_service `make test lint`, `make contracts-check`, the contract tests that name yue2 (grep
  `contract_tests/tests` for `yue2`, `compose`), web `make test lint`.
- On dev: one song in Create, YuE2, Length 1:00 on long lyrics: the take ends at 1:00 and the log says `cut at cap
  (semantic, 1500 tokens)`; the owner watches in the in-app browser.
- `helm run yue2 -p compose.seconds=60` once, same check.

## 4. Checks

- Auto (0) runs exactly as today: same cap, same golden output.
- A Length cuts at `seconds × 25` tokens, never above 18,500.
- The chip shows Auto, and a set value as a clock.
- helm run, helm mcp `run_workflow` and the Assistant set it with `compose.seconds`; `get_workflow` lists it.
- Mixer New take reruns the take's `made_with`, so its Length carries over.

## 5. Open points (defaults)

1. Chip stops: free slider 0:30 to 12:20, step 10 s, Auto default. Default: as stated; no preset 6:00 / 6:30 stops.
2. yue2-cover gets the chip? Default: no (the source song sets its length); the param is there for helm run and mcp.
3. Magic `standard.length: compose.seconds`? Default: no: a block's length would cut songs short; Magic stays greyed.
4. A recipe ("short song", seconds 390)? Default: no; the assistant.md line is enough.
5. Synth `peak_gb` ("14", the 12:20 worst case) as a formula over Length? Default: no; the synth node can't read
   compose's params, and over-reserving is safe.
6. Default Length: Auto (today). Not 6:30, so no one's runs change.
7. API version bump for a registry param? Default: none (plan 69: registry, no schema change), unless
   `make contracts-check` asks.

## Left open (W1-W5 built 2026-12-11; board OK'd by the owner the same day)

- Built: `compose.seconds` on the node (model.yaml, fixtures, contracts README "YuE2 songs"), the runner's
  `with_length`, the guides, and Create's quick row (`yue2.json` `[compose.instrumental, compose.plan,
  compose.seconds, seed.seed]`, its fixture too): the greyed "Not on YuE2" Length is now the Length chip (Auto, the
  existing popup: Auto switch, slider 0:30 to 12:20, step 10 s, 390 → "6:30"). No web code; W4's check is in
  `web_service/tests/components/audio-create.test.tsx` (the YuE2 case), not model-chip.test.tsx (no YuE2 there).
- Workflow files carry no `seconds` value: Create's field takes the node schema's default (0, Auto) and the runner
  reads `params.get("seconds") or 0`, so no `compose.seconds: 0` was added.
- The claude.ai copies (Design System artifact and the boards canvas) were not updated: the artifacts tools see no
  artifacts on this account ("not found" for both). `docs/design-system/` and `docs/mock/` hold the changes.
- W6's real user test (Create, YuE2, Length 1:00) and the `helm run yue2 -p compose.seconds=60` check: to do on dev.
- No "YuE2 section of the CLI docs" exists: the `helm run yue2 -p compose.seconds=390` example went into assistant.md's
  Length line instead.
- test_packs[yue2] fails in this worktree because `yue2-cover` is not offered without `envs/sheetsage` set up
  (unchanged by this plan; nodes and the other two workflows match the fixtures).
- No real model run: the cap is a plain `max_tokens` the token loop already honours (the "cut at cap" path is tested).

## Total

W1 2 + W2 2 + W3 3 + W4 1 + W5 1.5 + W6 2.5 = **12 h**.
