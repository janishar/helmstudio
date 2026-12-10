# Plan 74 · Batch runs for models that swap parts

[← Plan index](../README.md)

Owner, 2026-12-10: "once loaded the model on each run is unmounted?", "yes", "such batch work also work for qwen,
minimax and ltx etc". alpha.15 row 12.

**Status:** Backlog (owner, 2026-12-11: "drop it to backlog"); planned 2026-12-10, no code.

**Verdict.** Keep one run per release and add a **prefill**: when studio releases a run, the command also carries
the graphs of up to 8 of the same user's queued runs on the same model (`prefill`). Before its own sample, the runner
runs the swap-out stages (`unload_after`: enhance, encode) of all of them, stage by stage, with each big part loaded
once, and keeps the small results in its node cache. The next runs then hit the cache: no text encoder load, no
`alone` eviction, the transformer stays warm. Order, fairness, leases, cancel, progress, takes and the projector are
unchanged; runs that are not prefilled, or whose cache entry is gone, just encode as today. MiniMax H3 Image saves
about **42 s a picture** (~30%); LTX and Qwen (with Enhance on) get it for free; MiniMax H3 video and YuE2 need
nothing (below). One optional field, one column, one runner pass. About **24 h**.

## Corrections from the scout

| Assumed | Found |
|---|---|
| A run group needs a group id, a group command, a group lease, group cancel and group position (studio map, §5) | Not needed. The saving only needs the encodings in the runner's node cache before the next run starts: the cache already survives across runs (`consumer.py:62`) and its key ignores node ids and the seed (`graph.py` `keys`). The runs stay single releases; only the first carries the others' graphs. |
| A group must share a size class | No. Prefill runs only the swap-out stages (enhance, encode), whose inputs are prompt, references and seed (enhance), not the canvas. Sample and decode run per run as today, at each run's own size and peak. Same model signature is enough. |
| `unload_after` must be skipped for a batch | Only while another prefill node still needs the part: guard it with the existing `later()` (`graph.py:969-970`, ignored today at `:983-985`). |
| The cache holds the encodings until used | `Cache.SIZE = 24` entries (`graph.py:70`): 8 prefilled encodings plus their canvases plus each run's sample and decode outputs push the waiting encodings out (oldest first). SIZE goes to 64; `BYTES` (2 GB) stays the real limit. |
| Progress of the prefill can name a prefilled run's node | `evt.run.progress.node` must be a node of the run's own graph (schema). The lead reports on its own node of the same kind, `step` k `of` N. |
| H3 video needs one process for a group | After plan 71 an all-int8 t2v at the golden size is 33-36 s, DiT core load 0.6 s (mapped). Measure first (W5); a resident h3 only if loading is a real share (open point 3). |

## 1. Today (M5 Pro 64 GB)

| Model | What swaps per run | Measured |
|---|---|---|
| MiniMax H3 Image | enhance (if on) and encode are `alone` + `unload_after`: each run evicts transformer + VAE, loads the text encoder (25.7 GB), encodes, unloads it, reloads transformer + VAE (33.2 GB) | encode 21-24 s (load ~17 s); sample 84-87 s cold (load ~30 s); total 112-145 s, of which ~47 s loading, plus up to 10 s settle wait (GOTCHAS) |
| LTX-2.5 (mlx) | encode `unload_after` text encoder + connector, not `alone`: the transformer stays warm | Gemma load 0.4 s warm, 15.0-16.3 s cold (T9); encode 6.6-9.2 s of a 29.5-37.6 s run (GOTCHAS, plan 72) |
| Qwen Image | nothing, unless Enhance is on: enhance is `alone` + `unload_after` and evicts the 16.7 GB kept parts | not measured with Enhance on |
| YuE2 | nothing: 7.25 GB, all stages stay loaded | — |
| MiniMax H3 video (native) | one h3 child per run, `uses: []`: nothing for the runner to keep | all-int8 t2v 33.2 s, peak 9.8 GB (plan 71); before int8 ~118 GB read per run |

Every picture is its own run (Create ×N posts N runs, Magic one `createRun` per block, panel or view, a batch one per
row); the runner sees one command at a time (`max_ack_pending=1`).

## 2. Design

### What is prefilled

When the dispatcher releases run R on host H (`release`, `dispatcher.go:854`) and R's model plan has a component
with `unloads_after` (registry memory plan) and R was **not** prefilled on H (`runs.prefilled_on <> H` or null), it
adds `data.prefill`: up to **8** other runs that are

- the same owner, queued, not held, not released;
- the same model signature as R (`runModels`: family, variant, precision, compute) and the same baked LoRAs;
- eligible on H;
- not prefilled on H already; oldest first (both lanes: a batch row may be prefilled by an interactive run).

Each entry is `{run_id, workflow}` (the resolved graph, as `data.workflow`). The same transaction sets
`prefilled_on = H` on them. A run released later that was prefilled on H gets no `prefill` (its encoding waits in the
cache); the first one that was not starts the next pass. So 9 pictures cost one text-encoder load and one transformer
load, and later arrivals join the next pass.

### What the runner does

`graph.run(…, prefill=[graphs])`, before its sinks:

1. The **prefill nodes** = in the run's own graph and each prefill graph, the nodes whose stage has `unload_after`
   (H3 Image: enhance, encode; LTX: encode; Qwen: enhance). Prefill graphs' node ids are prefixed (`p3:encode`) in one
   merged node map; their output nodes are not sinks.
2. Ordered **stage by stage**: by the number of prefill nodes upstream (all enhances, then all encodes), own graph
   first in each step. Each is pulled with the existing `get` (a node already cached is a hit, as today).
3. `unload_after` releases only parts not in `later()`, which now includes the pending prefill nodes: the enhancer
   stays for the 9 enhances, the text encoder for the 9 encodes, then goes. `alone` is unchanged (its first use
   evicts the transformer once).
4. A prefill node that fails (`RunError`: an empty prompt, a reference under 32 px, an image that will not load) is
   logged and skipped; that run fails with the same reason when it runs. Cancel of R during prefill cancels R (the
   encodings done stay cached).
5. Then R's own sinks run as today. The next prefilled run hits enhance and encode in the cache: no `alone` release,
   the transformer + VAE are still resident under `keep_warm`, sample starts warm.

`Cache.SIZE` 24 → 64. Nothing else changes in residency: the prefill pass holds what the stage already plans (the
memory plan stays true), and the cached results are what `Cache.shed` already keeps (under 64 MB each).

### Rules

- **Fairness**: unchanged. Each run is still released alone by the same order (lane, round-robin, resident first,
  N = 4 / T = 180 s). The lead run takes longer by the prefilled encodes (H3 Image ~5-7 s each warm, ~45 s for 8);
  another user waits that once, then the user's next runs are shorter. If another user's run on another model goes
  between, the transformer may be evicted; the encodings stay cached, so the next run reloads only the transformer.
- **Cancel** of a prefilled run: as today (outbox delete or KV key); its cached encoding ages out. Nothing on the lead.
- **Failure** of the lead after prefill: the encodings stay cached; the others run as normal.
- **Retry** (lost lease, attempt 2) of a prefilled run: it runs as any run; if its host changed it encodes itself.
- **Progress**: the lead reports prefill on its own node of the same kind: `step` k `of` N, phase `encoding`
  (`enhancing` for enhance); its render time includes the prefill. Each prefilled run's own progress, status, takes
  (one per output, `(run_id, output_idx)`), Magic fill and batch row events are unchanged.
- **Policy**: `after_run: unload` clears the cache (`consumer.py:222-223`), so prefill gives nothing there (runs
  encode as today; no harm). A runner restart likewise.
- **Memory**: the encodings sit in the node cache on the device (unified memory). H3 Image's `Cond` is a few MB plus
  its reference images (PIL, CPU); 9 together are far under `Cache.BYTES` (2 GB), which the residency manager already
  frees first when short. Measured in W5 per model (text only and with 8 references).
- **Caps**: 8 prefilled runs (≤ 9 graphs in one command; a large graph is ~20 KB, under NATS' 1 MB). The open-run caps
  (100 interactive, 5 batches) are unchanged.

### Per model

- **MiniMax H3 Image**: the main gain. With Enhance on, the 27 GB enhancer also loads once per pass.
- **LTX-2.5**: encode is `unload_after`, so Gemma + connector load once per pass; the transformer already stays warm.
  Gain ≈ 0.4 s/run warm, up to ~15 s/run when Gemma is read cold. Measured in W5; it is the same code path, so no
  LTX switch. Dev and a2v swap two transformers in sample: not touched.
- **Qwen Image**: nothing with Enhance off; with Enhance on the enhancer and the 16.7 GB kept parts stop swapping.
- **YuE2**: no `unload_after` stage, so no `prefill` is sent.
- **MiniMax H3 video**: no `unload_after` stage (one native child), so no `prefill`. W5 times 4 back-to-back t2v runs
  with h3's phase log; open point 3.

### Contracts first (API 1.162 → 1.163)

- `cmd.run.execute` (version stays 1, additive): optional `data.prefill`, array of `{run_id, workflow}` (max 8; the
  workflow as `data.workflow`); runs of the same owner as the command. A runner that ignores it is still correct.
- `contracts/README.md`, Order: a "Prefill" paragraph (who is picked, `prefilled_on`, what the runner runs, progress
  on the lead). `evt.run.progress`: no change.
- Fixtures: one valid command with `prefill`, one invalid (9 entries).
- No openapi change, no new tool: Create's count, `run_blocks`, `make_views`, panels and `start_batch` (UI, Assistant
  and helm mcp) all make queued runs already and get it on their own. No UI, no board, no right-click menu: nothing
  new to act on.

## 3. Work

### W1. Contract (≈ 2 h)

`cmd.run.execute.schema.json` `prefill`, README Order "Prefill", two fixtures, `make contracts-check`.

### W2. Runner: the prefill pass (≈ 6 h)

`core/graph.py`: `run(…, prefill=())` merges prefixed prefill graphs, runs the prefill nodes stage by stage before the
sinks, skips a failing prefill node, guards `unload_after` with `later()`, reports prefill progress on the own node.
`Cache.SIZE = 64`. Tests (fake pack with an `alone` + `unload_after` encode): 3 graphs load the encoder once and the
transformer once; the second and third runs hit the cache and load nothing; a bad prefill prompt is skipped; a
single graph releases exactly as before.

### W3. Runner: the consumer (≈ 2 h)

`consumer.py`: read `data.prefill`, check each graph as `data.workflow` is checked (node schemas, owner prefix of its
images), drop a bad one with a log line, pass the rest to `graph.run`.

### W4. Studio: pick and send (≈ 6 h)

Migration `00095_prefill.sql`: `runs.prefilled_on text`. `release()`: when the plan has `unloads_after` and R is not
prefilled on H, select the matching queued runs (signature from `runModels`, eligibility on H), set `prefilled_on`,
add `prefill` to the message (`message.go`). A requeue (lost lease) clears `prefilled_on`. Go tests: 9 queued runs →
first command carries 8, the next 8 commands none, the 10th carries the next pass; another user's, another variant's,
a held run's never included; Qwen-off-enhance / YuE2 plan → none.

### W5. Measure on the Mac (≈ 5 h)

Before and after, dev Mac, `keep_warm`, internal drive and T9: H3 Image Create ×4 and ×9 (Enhance off and on, one
with 8 references: cache bytes), LTX ×4 (warm and cold Gemma), Qwen ×4 with Enhance on; H3 video ×4 t2v back to
back (baseline only, h3 phase times). Written to the packs' GOTCHAS.

### W6. Docs and gates (≈ 3 h)

Packs README (prefill and `unload_after`), GOTCHAS, alpha.15 row 12 → built. Gates: runner and studio
`make test lint`, `make contracts-check`, the contract tests touching `cmd.run.execute` and dispatch order, then the
full `make test` once.

### Real user test (≈ 1 h at the end, on dev)

Owner signs in; one Magic sheet with 6 views on MiniMax H3 Image: the first view shows `encoding k/6`, views 2-6 start
sampling at once; total time against a sheet before the change.

## 4. Expected time saved

| Case | Today | With prefill |
|---|---|---|
| H3 Image, 9 pictures, Enhance off | 9 × (112-145 s) ≈ 17-22 min, 9 × ~47 s loading | ~47 s loading once: ≈ 6 min less, ~42 s a picture (~30%); plus up to 9 settle waits of ≤ 10 s |
| H3 Image, Enhance on | + enhancer load each run (part of 117-122 s) | enhancer and text encoder once a pass (measured in W5) |
| LTX, 9 clips | Gemma + connector 9× | once: ~3 s warm, up to ~2 min cold |
| Qwen, Enhance on | 16.7 GB reload each run | once |
| YuE2, H3 video, Qwen Enhance off | — | unchanged |

## 5. Checks

- A single run (no `prefill`) releases, loads and outputs exactly as today (runner and studio tests; H3 Image golden
  bit for bit).
- 9 queued H3 Image runs: text encoder loaded once, transformer once (runner log), 9 takes, each with its own seed and
  size; Magic views filled as today.
- Cancel of run 5 of 9 while run 1 prefills: run 5 ends cancelled, the others finish.
- A prefilled run with a bad reference fails with today's message; the others finish.
- Memory plan unchanged (registry fixtures), no admission failure in the ×9 run.

## 6. Open points (defaults taken)

1. **Cap 8** prefilled runs a pass (one lead encodes 9). Default 8; the lead's extra ~45 s bounds another user's wait.
2. **Create ×N race**: N separate POSTs; if the 500 ms pass releases run 1 before the others exist, run 2 starts the
   pass and one extra swap is paid. Default: accept (no atomic group route).
3. **MiniMax H3 video**: default nothing. If W5 shows loading over ~20% of a back-to-back run, a later plan keeps h3
   resident (the omni `llama-server` child pattern, `core.child.start` + `evicted()`) or adds `--cond-out/--cond-in`
   to vendor/h3c.
4. **Other users between**: the transformer may still reload when another user's run on another model goes between
   (fairness wins). Default: accept; the encodings survive.
5. **`after_run: unload`**: default keep clearing the cache (prefill gives nothing under it).
6. **LTX Dev / a2v** transformer swaps: out of scope.

**Total ≈ 24 h** (W1 2, W2 6, W3 2, W4 6, W5 5, W6 3) plus the real user test.
