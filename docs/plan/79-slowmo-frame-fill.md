# Plan 79 · Slow-mo frame fill: RIFE and GIMM-VFI

[← Plan index](../README.md)

Owner, 2026-12-13: "put rife and gimm plan now, it will be optional to the current setting rife as default, when
changing length it will show a popup to select which, then loading while ithe slowmo is rendered"; the same day:
"when the clip is extended the original will also stay we can change the slow mo based on the original"; "i can
delete the slowmos as well else that can pile up stale"; "yes add the magic drag and plain drag popup"; "one option to delete all non used clips if i just need the
final, original stays"; asked "if a
change the length again what will happen to older clip" (answered in §2, Length again). alpha.16 row 9. Boards first: this doc, its index row, the
release row, the board [SlowmoFill](../mock/SlowmoFill.dc.html) (SF1-SF10) and the design system. No service code until
the owner approves the frames.

**Status:** Approved (owner, 2026-12-13: "Approve, build"); built on feat/slowmo (P1-P5, P6's design system and boards; P0 waits for the weights download yes; the full suite and the dev user test not run yet).

**Verdict.** When a video clip is made slower, a popup asks how to fill the new frames: **Repeat frames** (today),
**RIFE** (the default, preselected) or **GIMM-VFI** (Best). A model pick renders the slowed span as a **fill
version**, a hidden take made from the clip's original take; the clip shows a loading bar until it is ready, then
plays it. The original take always stays on the clip: every later fill (another length, another model) renders from
the original, so fills never stack. A clip switches between Original and its fill versions, and a fill version can be
deleted (the clip goes back to Original). One new torch pack `vfi` (variants RIFE 4.25 and GIMM-VFI-R) in the runner's
torch env, no new venv. A plain edge drag that makes a video shot or clip longer than its take opens the same popup,
so the owner never sets Time › fill first. About **29 h**.

## Corrections from the scout

1. **There is no speed number.** A clip is slowed by **Slow or fast to fill** (API 1.113): `speed: "fill"` plus a
   `hold` (its length); the rate is what it plays ÷ its length, `(out − in) / hold`, held to 0.25×-4×
   (`studio_service/api/timeline/rules.go:27`, `speedRange` :702). "Slower" means a fill clip whose hold is longer than
   its span (rate < 1). The places that change it: the clip menu Speed › Slow or fast to fill
   (`web_service/components/timeline/sequence.tsx:146`), the inspector's Length (`FitTime`, `editor.tsx:2822`), and
   an **edge drag** on a fill clip (`web_service/lib/timeline.ts:864`: it changes `hold`). Audio's "Fill to the next
   clip" is sound only: no frames, no popup.
2. **Repeat frames today:** export trims in..out and runs `setpts=(PTS-STARTPTS)/rate`
   (`studio_service/api/timeline/export.go:215`), then `pictureSteps` resamples with `fps=<sequence fps>`, which
   repeats frames. The Timeline preview and Magic Play use the browser's `playbackRate` (`lib/timeline-preview.ts:210`,
   `lib/magic-play.ts:98`).
3. **bake.go's `Rate` is Magic's old "Slow · 0.5×" effect** (`bake.go:166`, 0.5-2), no longer offered since 1.113
   (`components/magic/menus.ts:466`); an old board's badge still bakes. Not in scope: Magic's slow-mo is the block's
   `speed: "fill"` (`api/magic/ops.go:87`, `rules.go:947 FillRate`), carried by Send (`send.go:260`, its rate wins
   over Slow).
4. **Assistant and helm mcp** have no speed number either: `edit_timeline` `set {clip, speed: "fill", hold}`
   (`api/timeline/agent.go:43`, `edit.go:728`) and `edit_board` block `set {speed: "fill"}` with a `trim` for the
   length. Frame fill rides those ops as one new key, no new tool.
5. **Upscale is the pattern, with one change.** Upscale is a run (`POST /v1/studio/takes/{take_id}/upscale`, 202 Run,
   `plan: true` for the estimate, contract 1.124) that makes a new take; the Timeline then *replaces* the clip's take
   ("Use on clip"). Slow-mo must not replace it (the owner: the original stays): the clip keeps its `take_id` and the
   fill version is resolved from it.
6. **Runner:** torch packs run in the runner's own native env with the `torch` extra
   (`runner_service/pyproject.toml:18`); SeedVR2 runs a child process only because it drives ComfyUI. RIFE is plain
   PyTorch (torch, numpy), in-process. GIMM-VFI's official code needs `cupy` (CUDA only): it is vendored with a pure
   PyTorch path (open point 3).
7. **The live line is alpha.11 → origin alpha.16 at API 1.167.0** (Storage), not main's; this branch was reset onto
   alpha.11 (44f26311) so the release list has rows 1-8.
8. **A plain extend today** (no `speed`): on **Magic** a video block may be longer than its take; the take plays and
   the rest is an empty slot, **black** (Send's `<block>-rest` slot, `api/magic/send.go:554`; Play's `.rest`,
   `lib/magic-play.ts:273`). On the **Timeline** a plain V1 video clip cannot pass its take's end: the out edge
   **stops at the take's end** (`lib/timeline.ts:855`, `o_ ≤ src`). Neither holds the last frame or loops (only a
   baked block holds, `bake.go`).

## 1. Research

| | RIFE 4.25 (hzwer/Practical-RIFE) | GIMM-VFI-R (GSeanCDAT/GIMM-VFI, NeurIPS 2024) |
|---|---|---|
| Licence | MIT (code and weights) | S-Lab License 1.0: **non-commercial** (weights: no tag on HF, taken as S-Lab) |
| Weights | ~20 MB `flownet.pkl` (unconfirmed size); Google Drive and Baidu only, an MLX mirror `mlx-community/RIFE-4.25` | HF `GSean/GIMM-VFI`: `gimmvfi_r_arb_lpips` 79 MB + `raft-things` 21 MB (~100 MB); the F variant 123 MB + FlowFormer 65 MB |
| Mac MPS / NVIDIA | Plain PyTorch, both expected; MPS unmeasured (watch `grid_sample` border padding) | Official: NVIDIA only (cupy). A pure PyTorch port exists (PineCookie ComfyUI-PCK-VFI, CPU and CUDA tested) |
| Speed | Real time and faster on NVIDIA at 720p (no official figure); Mac: measure in P0 | Several times slower than RIFE (flow + implicit decoder); no figures; 2K at 8× ~7.9 GB on a V100 |
| Any timestep | Yes from 4.0: `inference(I0, I1, timestep)` takes any t in 0..1 | Yes, built for arbitrary t |

Sources: github.com/hzwer/Practical-RIFE, github.com/GSeanCDAT/GIMM-VFI (LICENSE), huggingface.co/GSean/GIMM-VFI,
huggingface.co/mlx-community/RIFE-4.25, comfy.icu/extension/PineCookie__ComfyUI-PCK-VFI,
github.com/Fannovel16/ComfyUI-Frame-Interpolation (MIT; RIFE 4.0-4.9 only, no GIMM). Licence is stated, not a filter.
Nothing downloaded.

## 2. Behaviour

- **The popup (SF1).** A change that leaves a **video** clip (Timeline V1, a Magic video block) slower than 1×
  opens "Slow-mo", headed with the clip and its new rate ("Shot 2 · 0.5×"), before anything is committed:
  - **Repeat frames**: today, nothing rendered.
  - **RIFE** (preselected): its estimate ("~20 s").
  - **GIMM-VFI** · Best: its estimate ("~3 min").
  - Foot: Cancel (the length change is not made; a drag snaps back) and **Fill** (one edit: the new length and the
    choice). Enter = Fill.
  - Triggers: Speed › Slow or fast to fill, the inspector's Length, a fill clip's edge drag on release, the Magic
    block's Time › fill and its trim, and a **plain drag** (below). Speeding up (rate ≥ 1), audio and images never
    ask.
- **Plain drag (SF9, SF10).** An edge drag that makes a video shot or clip **not** on fill longer than its take
  opens the popup on release, with a first group for the extra length: **Slow-mo** (preselected; then the three
  cards) or today's: **Black** on Magic, **Keep 5.0 s** on the Timeline (the clip stops at its take's end). Picking
  Slow-mo makes one edit: the new length, `speed: "fill"` and `frames` (Magic: the `trim` and the block `set`; the
  Timeline: `set {clip, speed: "fill", hold, frames}`). With the other one picked the cards dim and Fill reads Done.
  A drag that stays within the take (un-trimming) never asks.
- **Not installed (SF2).** A model whose weights are missing is greyed with "Not downloaded · Models"; GIMM-VFI on a
  host it cannot run on "NVIDIA only" (if P0 shows MPS fails); with no runner on, both "Runner off". Repeat frames is
  always there; if RIFE is greyed the preselection falls to the next model that can run, else Repeat frames.
- **Loading (SF3).** The clip commits at once with its new length and plays repeat frames meanwhile; a thin bar on
  the clip's foot and "RIFE 42%" show the run (the run's own progress). Queued behind another run: "Waiting".
  Right-click › Slow-mo › Stop ends the run (the clip stays on Original).
- **Done (SF4).** The bar goes; a small "RIFE" badge sits with the clip's other badges (Fit, Speed, Off); Play,
  scrub and export use the fill version frame for frame.
- **Versions (SF5).** Right-click › **Slow-mo ›**: Original, then each fill version of this clip's take ("RIFE ·
  0.5×", "GIMM-VFI · 0.5×", the current one ticked), then Fill again… (the popup, from the original), and two danger
  items last: **Delete version…** and **Delete unused…**. Picking a version made at another rate restores the length it was made for. The original is
  never listed for delete.
- **Delete (SF6).** Delete version… confirms "Delete RIFE · 0.5×?" (the shared confirm, Delete in coral). A clip using
  it (in any sequence or board) goes back to Original in the same step. Fill versions are takes, soft deleted as
  takes are.
- **Delete unused (SF6C).** Deletes every fill version of this clip's original that no clip or block uses (in any
  sequence or board); the version in use and the original are always kept. Confirm "Delete 3 unused? · 1.2 GB",
  "Keeps RIFE · 0.5× and Original"; then the toast "Deleted 3 · 1.2 GB". Greyed "None unused" when there are none.
- **Error (SF7).** A failed run leaves the clip on Original with a coral "Fill failed" badge; its Slow-mo menu shows
  Original ticked and Try again; the reason on hover ("Out of memory", "Model missing").
- **Length again.** A new length is a new rate, so it makes a new fill version from the original. The older version
  stays in the clip's Slow-mo list, unused, until deleted (manual delete only, open point 6). If a version with the
  same model and frame count is already there it is used at once: no render, no wait. Dragging back to the original
  length (1×) plays the original: no popup, nothing deleted.
- **Remember.** Each popup preselects the last model picked on this device, RIFE until then (open point 1); a plain
  drag's group starts on Slow-mo (open point 11).

## 3. Data

- **Clip and block:** one new key `frames`: `"repeat"` (absent, today) | `"rife"` | `"gimm"`. Only on a video clip
  or block with `speed: "fill"` and rate < 1 (rule `frames_clip`, "Slow-mo fill is for a slowed video clip").
  `take_id` stays the original's.
- **Fill version** = a take with `fill_of: <source take>` and `fill: {model, in, out, frames, fps}`: the source span
  in..out rendered to exactly `frames` frames (hold × sequence fps) at that fps, video only (sound stays the
  original's, retimed as today). Hidden from the Gallery grid; counted under takes in Storage.
- **Resolving:** a clip with `frames` plays the newest ready fill take of its `take_id` whose `{model, in, out,
  frames, fps}` match its own; none ready → repeat frames, plus the run's state for the clip (running, waiting,
  failed). Because the key is the original's span, a new length or model always renders from the original: fills
  never stack.
- **Starting the run:** the edit that sets `frames` (or changes the length, span or fps of a clip that has it) starts
  the fill run after the commit when no matching version exists or runs (idempotent on the key); `try_*_edit` shows
  its estimate. The run is an ordinary run in the take's session (as Upscale's), so the queue, progress and Stop are
  today's.
- **Versions on a clip:** `show_timeline` / `show_board` and the sequence response list a clip's `fills` (take id,
  model, rate, state, progress).
- **Delete:** today's take delete; for a fill take studio also sets `frames: "repeat"` on every clip and block that
  resolved to it (a new revision of each, in the same transaction). **Delete unused:** one route, the used check
  done in studio in one transaction (versions used by any clip or block kept).
- **Export and Send:** export reads the fill version 1:1 (no setpts, no fps resampling); a fill still running makes
  the export wait for it (open point 5). Send to timeline carries a block's `frames`.

## 4. Contracts (API 1.168.0)

- **openapi.yaml:** `Clip.frames`, `MagicBlock.frames` (enum), the `set` op key on `edit_timeline` and the block op;
  `Take.fill_of`, `Take.fill`; `TimelineClip.fills[]` and `MagicBlock.fills[]` (`{take_id, model, rate, state,
  progress, used}`); `DELETE /v1/studio/takes/{take_id}/fills?unused=true` → 200 `{deleted, bytes}` (Delete
  unused; the take is the original); `POST /v1/studio/takes/{take_id}/fill` `{model, in, out, frames, fps, plan}` → 200 FillPlan (the
  popup's estimates, nothing run) or 202 Run (what the edit starts; also the Assistant's Try again). 409 "No slow-mo
  model: Models", "no runner …"; 422 "Not a video", "Over 20 s". Rule texts `frames_clip`.
- **messages:** none new (runs, `evt.run.*`).
- **registry:** the `vfi` pack's `model.yaml` against `registry.schema.json`; no schema change expected (checked in
  P1).
- `make contracts-check`; `make gen` in studio, web, cli.

## 5. Runner pack `vfi`

`runner_service/packs/vfi/` (family `vfi`, title "Slow-mo"), `runtimes.native: {env: native, devices: [mps, cuda]}`,
in-process (no child), the `torch` extra only (GIMM's few pure-Python imports join it, as `addict` and `easydict`
did). Variants:

- `rife-4-25`: the vendored IFNet (MIT, Practical-RIFE `train_log` code), weights from a mirror (open point 2),
  `licence: mit`, not gated.
- `gimm-r`: vendored GIMM-VFI-R with a pure PyTorch warp and correlation instead of cupy, weights
  `GSean/GIMM-VFI` (`gimmvfi_r_arb_lpips.pt`, `raft-things.pth`), `licence: s-lab`, `must_accept: true`.

Stage `fill`: params `source` (video, max 20 s), `in`, `out`, `frames`, `fps`, `scale` (auto 0.5 over 2K); phases
Load model, Decode, Fill, Encode; out a video take. Frame k is at source time `in + k·(out − in)/frames`, read as the
pair around it and t between (both models take any t), so any rate and any fps change come out exact. `peak_gb`
from P0's measures. `assistant.md` from the official READMEs (the rule for new models).

## 6. Studio

- `timeline` and `magic`: the `frames` key, its rule, the resolver, the run start after commit, `fills` on the
  response, the delete reset, export's 1:1 branch (`export.go` beside `c.fill()`), Send's carry.
- `studio`: the fill route (plan and run, modelled on `upscale.go`), the Assistant's `edit_timeline` / `edit_board`
  `frames` arg and their guides, `delete_take` on a fill version and `delete_take {take_id: <original>, unused_fills: true}` (Delete unused), `show_*` listing `fills`.
- `cli/mcp.go`: the same args through helm mcp (it forwards the ops).

## 7. Web

- The Slow-mo popup (a Modal like Upscale's, three option cards, no scroll), opened by the four triggers before the
  edit commits; the device's last pick (localStorage).
- TimelineClip and the Magic block: the loading bar and %, Waiting, the model badge, Fill failed.
- The clip menu's Slow-mo › submenu (ids `clip.slowmo.*`, `block.slowmo.*`) in the shared menu, under Edit in time
  after Speed; the confirm for Delete version….
- Timeline preview and Magic Play: a fill version plays at 1× in place of `playbackRate`.

## 8. Phases

| # | What | Estimate |
|---|---|---|
| P0 | Spike on the M5 Pro: RIFE 4.25 and GIMM-R (pure PyTorch) on MPS, a 5 s 864×480 shot to 0.5×: time, peak, look; CUDA left for an NVIDIA host | 3 h |
| P1 | Contracts (1.168.0), fixtures, contract tests | 2.5 h |
| P2 | Runner pack `vfi`: two variants, stage, downloads, tests (fake mode echoes) | 5 h |
| P3 | Studio: key, rule, resolver, run start, route, delete reset, export, Send | 6 h |
| P4 | Web: popup (with the plain-drag group), clip states, menu and versions, confirm, preview | 9 h |
| P5 | Assistant and helm mcp args, guides | 1.5 h |
| P6 | Design system and boards (ContextMenus, TimelineClip), full `make test`, the real user test on dev | 2 h |
| | **Total** | **29 h** |

## Open points (decided by me, 2026-12-13; the owner may change any)

1. **Remember the choice?** a) always RIFE; b) the device's last pick preselected; c) a "Don't ask" that fills
   silently. **b**: the owner asked for the popup each time; b keeps it one click.
2. **RIFE weights source** (Google Drive only upstream): a) mirror 4.25 to the owner's HF (MIT allows, as the LTX
   int8 repo); b) `mlx-community/RIFE-4.25` (MLX format, needs a converter); c) fetch from Drive. **a**.
3. **GIMM-VFI on Mac:** a) vendor with a pure PyTorch warp and correlation (as PCK-VFI); b) NVIDIA only, greyed
   "NVIDIA only" on a Mac. **a**, and fall back to b if P0 shows it too slow or wrong on MPS.
4. **Which GIMM:** a) R-P (RAFT, perceptual; the demo default, ~100 MB); b) F-P (FlowFormer, ~190 MB, slower). **a**.
5. **Export while a fill runs:** a) wait for it (Export's foot "After 1 slow-mo"); b) export with repeat frames.
   **a**; a failed fill exports repeat frames with a warning.
6. **Unused fill versions:** a) manual delete only, counted under takes in Storage; b) cleaned when no clip uses them
   for 30 days; c) a Clear item in Storage's Clear caches. **a** (the owner's ask is delete; Storage shows them in
   takes).
7. **Length cap:** a) the source span ≤ 20 s, as Upscale; b) none. **a**.
8. **A different fps (a 24 fps take in a 30 fps sequence) at 1×:** a) out of scope, no popup; b) offer fill too. **a**:
   the same stage can do it later.
9. **Pack name in the UI:** "Slow-mo" on Models and menus; the models "RIFE" and "GIMM-VFI". Kept.
10. **Magic's old Slow effect:** left as is (not offered since 1.113). Kept.
11. **Plain drag preselection:** a) Slow-mo · RIFE, the group remembered per device with the model; b) today's
    (Black / Keep) first; c) Slow-mo · RIFE always, never remembered. **a**: the owner slows shots mostly by dragging.
12. **When a version matches:** a) same model and the same frame count over the same source span (the key in §3);
    b) a rate within 1 %. **a**: exact, so a reused version never plays a frame off.
13. **Delete unused for the Assistant and helm mcp:** a) `delete_take` per id from the listed `fills` (`used` false);
    b) one arg `delete_take {take_id: <original>, unused_fills: true}` on the same route as the menu. **b**: one call,
    and the used check stays in studio, not in the agent.
14. **A global "Delete unused slow-mo" in Storage:** a) no, per clip only; b) a Storage row action over every
    original. **a** (the owner asked per clip); Storage counts them under takes.

## Decided while building (2026-12-13; the owner may change any)

1. **P0 done 2026-12-13 (below, "P0 on the M5 Pro").** Studio's estimates are fitted to it: RIFE `1 + 0.035 × MP ×
   frames` s, `0.5 + 1.3 × MP` GB; GIMM `10 + 1.6 × MP × frames` s, `2 + 14 × MP` GB; the stage's `peak_gb` is
   GIMM's (`2 + 14 * mp`). Before P0 they were the board's guesses (RIFE `5 + 0.15 × MP × frames` s, GIMM
   `10 + 1.7 × MP × frames` s, peaks `1.5 + 0.6 × MP` and `3 + 2.5 × MP` GB).
2. **`fills` sit beside the document, not in it**: `Timeline.fills` and `MagicBoard.fills`, maps by clip / block id
   (§3 and §4 said `TimelineClip.fills[]` and `MagicBlock.fills[]`). The clip and block schemas are the stored,
   written shapes (`additionalProperties: false`); answers beside them follow `MagicBoard.status`.
3. **The rule `frames_clip`**: normalize drops `frames` on a V1 video clip that is not slowed (1× again, `speed:
   null`, a faster fill) instead of refusing it, so a drag back to 1× just plays the original; it is a problem on any
   other clip, and the `set` op that sets it on a clip it leaves not slowed is the edit error `frames_clip`.
4. **The fill key's model**: the vfi workflow carries it as the model node's variant (`rife-4-25`, `gimm-r`); the
   fake `echo-fill` has no model node, so its stage takes a `model` param. Fill versions need no migration: `fill_of`
   and `fill` are read from the take's `made_with` (as `upscale_of`).
5. **`FillRequest` names the session's owner** with `timeline_id` or `board_id` (the run goes in that session, so the
   editor's event stream shows its progress), as Upscale's `timeline`.
6. **The vfi pack runs on the torch runner** (`runtimes.torch`, `torch.py`, in-process), not `native` as §5 wrote:
   in-process torch is the torch runner's (an NVIDIA host always runs `torch`, `native` only with SGLang or zonos3).
   Both checkpoints are torch.save files, loaded by the pack's own `load_component`; the core's weight suffixes gain
   `.pkl` (RIFE's `flownet.pkl`). The stage takes its span as the `source` media's trim (`in`, `out`), so the 20 s cap
   is the core's own `max_s` on the span.
7. **RIFE weights: no `source` yet.** Upstream ships 4.25 on Google Drive only, which the downloader cannot fetch, and
   the owner's HF mirror (open point 2a) is not approved: the variant's folder is `RIFE` (where the 4.25 release folder
   already sits on this Mac) and Models shows it present or not; a download needs point 2.
8. **GIMM-VFI-R is vendored (2026-12-13, after the merge into alpha.11; owner: "yes, fetch gimm, merge and build
   mac app").** `runner_service/packs/vfi/vendor/gimm` holds GSeanCDAT/GIMM-VFI's R-variant inference code at commit
   `dbc56449` (S-Lab License 1.0, non-commercial; VENDORED.md lists every change): cupy's softsplat kernel re-written
   as a plain PyTorch scatter (forward only), the warp grid on the flow's device, no omegaconf (plain dataclasses), no
   scipy at import. No new venv: everything it imports is in the torch extra (einops). RAFT's correlation was already
   plain PyTorch (`alt_cuda_corr` is optional upstream). The checkpoint `gimmvfi_r_arb_lpips.pt` holds RAFT, so
   `raft-things.pth` stays in the download (upstream's pair) but is not read. One call per source pair makes all its
   new frames (up to 8), so RAFT's flow is computed once per pair. Studio no longer greys GIMM-VFI "Not in this
   build"; the contract's reason list drops it (API 1.169.0, description only). Weights in `~/GenAI/models/GIMM-VFI`
   (already there, 100 MB; no HF cache copy). `source.revision` stays `main` (the fixtures carry it).
9. **RIFE computes in float32 on Metal, fp16 on NVIDIA**; the model node's precision reads fp16 (not a choice) as the
   core offers no fp32 precision.
10. **Runs start from studio's write paths**: `EditTimeline`, every `editTimeline` write (the whole document, add clips,
    undo, redo, restore), `EditMagicBoard` and every `editBoard` write; each fill run is made under a savepoint, so a
    refusal (the open-runs cap) never fails the edit. A failed run is not restarted by a later edit (Try again is the
    route). Send's new sequence starts its fills on its first edit or answer write (not on Send itself).
11. **Export while a fill runs (open point 5a) is not built**: a clip whose fill is not ready exports repeated frames
    (no wait, no "After 1 slow-mo" foot). The 1:1 read of a ready version is built.
12. **Picking a version on another span** (made for other in..out) is greyed "Another part of the take" on the Timeline:
    a version restores its length, not a slip.
13. **The agent views carry `fills` beside the clips** (`TimelineAgentView.fills`, `MagicAgentView.fills`) and a Magic
    agent block its `frames`; the Timeline agent clip's own fields are unchanged (its fixtures stay).
14. **The fill key matches within 20 ms** on in, out and fps (a span snapped to the take's grid is still the same).
15. **Web triggers ride the edit paths**: the Timeline wraps its commit for the lanes and the inspector (a set hold or
    a trim that leaves a V1 video clip slower asks first; Speed › Slow or fast to fill stays 1× until the Length is
    typed, which asks); a plain out-edge drag past the take's end asks on release (Slow-mo trims out to the take's end
    and slows over the rest; Keep commits the drag as it stopped). Magic wraps the board's edit: any edit that leaves
    a video shot longer than its take (a fill shot's trim, Time › fill, a plain drag) asks; Black is the edit as it was.
    The popup's answer is one edit with the length and `frames` (the Timeline's edits hook takes several ops as one
    revision).
16. **SF9's dashed outline and grip are not drawn**; Magic's drag tip adds the rate ("Trim end · 5.0 s → 10.0 s ·
    0.5×"). The popup's head glyph is lucide Clock (the board's clock).
17. **Live progress** comes from the sequence's session events (fill runs run in it) and the 3 s reload while a fill
    waits or renders; on a board, a fill run counts as going (the board is read again until it lands; Stop runs stops
    it too).
18. **Review fixes (2026-12-13).** Stop (any cancel of a fill run) puts its clips and blocks back on Original
    (`frames` removed, a studio revision), so a later edit never starts it again. A fill version is refused as a
    source (`Not a video`): fills never stack, also through a clip replaced with one. GIMM-VFI is greyed `Not in this
    build` in the popup until its code is vendored. When the plan call fails (`Over 20 s`…) both model cards are
    greyed with its reason and Repeat frames is picked.
19. **Versions stay reachable**: `fills` lists every V1 video clip's and video block's versions, slowed or not, so
    Delete unused works after a drag back to 1× or a speed removed; picking a version sets `speed: fill` again.
    Deleting an **original** deletes its fill versions with it (they can never play again), not a Storage row.
20. **Retry for agents**: an `edits` op that names a model in `frames` tries a failed key again (no new tool); the
    menu's Try again stays the route.
21. **Magic drops `frames`** on an edit that leaves a shot at or above 1× (as the Timeline's normalize, decision 3).
22. **Dry runs show the estimate**: `try_timeline_edit` / `try_board_edit` add `<id>: slow-mo RIFE renders N frames,
    ~20 s` per run the edit would start.
23. **Used by N** counts every sequence and board: `SlowmoFill.uses`, counted by studio.
24. **The vfi stage memory-maps the decoded span** from a raw temp file (a 20 s 4K span is ~15 GB): RAM holds only
    the frames read; peak_gb drops its decoded-frames term. Decode reports 0% (the bar moves only in Fill).
25. **Not a video** shows greyed on Timeline image and slot clips and Magic image blocks (SF5B).

## P0 on the M5 Pro (2026-12-13)

The pack's own `fill` stage on MPS (torch 2.15, float32), the runner's torch venv, weights from `~/GenAI/models`:
LTX shot s12 (960×512, 24 fps), source span 2-7 s, Scale auto (full). Script and outputs:
the session scratchpad `p0_bench.py`, `p0/p0b.json`, `p0/{rife,gimm}_{0.5,0.38}.mp4`.

| Model | 0.5× (240 frames, 120 new) | 0.38× (316 frames, 196 new) | GPU pool peak | Load |
|---|---|---|---|---|
| RIFE 4.25 | 3.7 s | 8.4 s | 1.1 GB | 0.1 s |
| GIMM-VFI-R | 162 s (1.35 s a new frame) | 310 s (1.6 s a new frame) | 8.9 GB | 0.2 s |

- **Clean:** this run (18:38-18:47) had the GPU idle before it (3 %) and the Mac app's MLX runner idle through it
  (checked every 10 s); git merges ran on the CPU meanwhile. An earlier run (17:35-18:04) **overlapped an LTX render**
  in the Mac app and also sampled memory every 50 ms: RIFE 4.0 / 11.9 s, GIMM 557 / 776 s, 10 GB; **not used**.
- **Process RAM** 0.9 GB peak (the span is memory-mapped).
- **Quality:** each odd frame of the span rebuilt from its neighbours at t = 0.5, PSNR to the real frame over 20
  pairs: RIFE 41.7 dB, GIMM-VFI 41.8 dB, a plain 50 % blend 42.7 dB. This shot barely moves (a slow walk toward the
  camera), so the measure does not separate them; frame 151 of both 0.38× outputs side by side: clean, no ghosting or
  tearing, the two alike. A fast-motion clip is the test still to run for GIMM's edge.
- **Speed:** GIMM is ~40× RIFE here: RAFT (20 iterations each way) and the full-size synthesis run once per pair; its
  several new frames of a pair share one RAFT pass (0.38×: 1.6 s a frame vs 1.35 s at one frame a pair).
- **Memory:** GIMM's pool holds 8.9 GB at 0.49 MP, so a 1080p take (2.1 MP) is estimated near 31 GB at full scale;
  not measured (the fit is from one size).
- CUDA is left for an NVIDIA host.
