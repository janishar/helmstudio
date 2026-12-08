# Plan 65 · Image → SVG

**alpha.13 row 2** (owner, 2026-12-08: asked "Plan Image → SVG (alpha.13 row 2) next?", answered "yes Image → SVG").
Planning only: this doc and the board docs/mock/ImageToSvgBoard.dc.html; no service code until the owner approves.

An image take (a logo, title art, an icon) redrawn as an editable SVG: an **Image → SVG** workflow in Create, a
**To SVG…** item on an image take's right-click menu, and SVG takes that code shots can draw, cut, morph and recolour.

## Corrections from the scout

1. **No new route and no new menu plumbing.** A pack workflow with `"action": "To SVG"` and an image `media` param is
   already offered by `GET /takes/{id}/uses` (TakeOffer, openapi.yaml l.7070) under Use in ›. The take menu lifts some
   offers to the top level by action (`splitOffers`, web_service/lib/takes.ts l.302: `EDITS`, audio only today). "To
   SVG…" is that list widened to image takes, not a new route like `POST /takes/{id}/upscale`.
2. **No new Assistant or helm mcp tool.** `run_workflow` (both) runs any registry workflow with a take as input; the
   pack's `assistant.md` and a recipe tell the Assistant when to use it. A dedicated tool is open point 7.
3. **A take cannot hold an SVG today.** `TakeKind` is `[image, video, audio]` (openapi.yaml l.6624); the runner's
   `output` node stores a PNG or an MP4 (runner_service/packs/README.md l.30). Plan: an SVG take is **kind image with
   `format: svg`** (as SoundClass is a class on kind audio, never a kind of its own), stored as `<n>.svg` plus a
   `<n>.png` poster. Everything that shows images (cards, Timeline stills, Magic refs) keeps working off the poster.
4. **files_service refuses SVG uploads** (`uploadTypes` = png, jpeg, webp; files_service/api/file/controller.go l.47).
   This plan does not add SVG uploads (open point 9); it only serves the runner's own, sanitised SVGs.
5. **Code shots already allow `.svg`** in a bundle (code_service/ops.py l.70, req.code.ws.schema.json l.152, plan 59
   l.315). Inputs are `image | audio | video` and copied into the bundle at pack time (plan 59 l.216). The SVG take only
   needs to be copied as `inputs/<name>.svg` instead of its PNG, with `format` in `helm.json`.
6. **Unlimited-SVG is CUDA-only as shipped.** Its `modeling_unlimitedsvg.py` hardcodes `.cuda()` and
   `torch.autocast("cuda")` (l.505, l.914–971), and its card pins `transformers==4.46.3`; the runner's venv has
   transformers 5.23 and torch 2.15 (MPS available). So it needs a native pack (child process) with its own venv, and a
   small device patch (open point 2). Upstream says x86-64 Linux + NVIDIA only; no MPS or MLX in the repo.
7. **There is no prompt.** The model takes one fixed prompt, `<image> SVG:`. The only user setting upstream names is
   temperature (0–0.3 exact, 0.5–0.8 photos). The Create form has no prompt box.
8. **Local load test not run.** It needs `transformers==4.46.3`, `addict`, `easydict` installed (downloads) plus the
   device patch; the brief said no downloads. It is phase 0's spike, with numbers recorded here.

## Model comparison (2026-12-08)

Licence is not a filter (owner rule). Stars as of today.

| | Unlimited-SVG (Baidu) | OmniSVG 1.1 | StarVector | vtracer | potrace |
|---|---|---|---|---|---|
| Kind | VLM writes SVG (DeepSeek-OCR encoder + MoE decoder) | VLM (Qwen2.5-VL) + SVG tokens | VLM (StarCoder) | Classic colour tracing | Classic 1-bit tracing |
| Size | 3.34B, ~0.5B active, 6.2 GB bf16 | 4B 7.7 GB · 8B 17.2 GB | 1B · 8B | ~5 MB wheel | tiny |
| Input | any image, 2048² padded | icons, illustrations, characters | icons, logos, diagrams; "will not work" on photos | any | black and white only |
| Output | structured, few paths, real text and shapes, up to ~30k tokens | structured, up to ~4k tokens | structured, short | exact but many stacked paths, not semantic | exact outlines |
| Speed | upstream: "real-time past 10k tokens" (CUDA); community MLX port: 78 tok/s on a 16 GB M5 (unverified) | 2k tokens ≈ 37 s (4B, GPU) | 8–16 s each (A100, third-party) | ms–1 s | ms |
| Mac (MPS) | not official; `.cuda()` patch needed; MLX port reported, repo not found | not mentioned (CUDA 12.1) | not mentioned | yes (CPU) | yes (CPU) |
| NVIDIA | yes (transformers, vLLM) | yes, 17 GB for 4B | yes, vLLM | n/a | n/a |
| Maintained | released 2026-12-01, 4.1k stars | weights 2025-12, 2.7k stars | last news 2025-09, 4.7k stars | 1.0.0, 7.7k stars | stable, old |
| Licence | MIT | code Apache-2.0 | Apache-2.0 | MIT | GPL-2.0 |
| On disk | yes, T9 (`~/GenAI/models/Unlimited-SVG`) | no | no | no | no |

**Verdict.** Unlimited-SVG is the only one that redraws anything (logos, title art and photos) as structured,
editable SVG at a long length, with the smallest active compute, MIT, and already downloaded. OmniSVG is the runner-up
(shorter outputs, 2.5× the weights, no Mac path either). StarVector is icons-only. vtracer is the cheap exact fallback
that runs anywhere but gives stacked blobs that code shots cannot morph meaningfully.

**Recommendation: Unlimited-SVG** (open point 1), vtracer held back as a fallback only if the Mac spike fails or is
slow (open point 3). The owner picks.

Sources: [Unlimited-SVG repo](https://github.com/baidu/Unlimited-SVG),
[model card](https://huggingface.co/baidu/Unlimited-SVG), [OmniSVG](https://github.com/OmniSVG/OmniSVG),
[StarVector](https://github.com/joanrod/star-vector), [vtracer](https://github.com/visioncortex/vtracer),
[MLX port report](https://www.besthub.dev/articles/baidu-unlimited-svg-0-5b-active-params-editable-svg-generation-mac-local-run-via-mlx-280f8d353fef),
[VectorArk CVPR 2026 supplement](https://openaccess.thecvf.com/content/CVPR2026/supplemental/Gehlaut_VectorArk_Learning_Practical_CVPR_2026_supplemental.pdf)
(third-party speed numbers).

## Official usage guide

There is no prompt guide: the model card's **Inference** section is the guide
([model card](https://huggingface.co/baidu/Unlimited-SVG), also `README.md` in the weights folder). It says:

- Prompt is always `<image> SVG:`; `base_size = image_size = 2048`, `crop_mode=False`.
- Pre-process: EXIF transpose, alpha composited onto white, `ImageOps.pad` to 2048 × 2048 on grey (127) without tiling.
- Greedy by default (`do_sample=False`, `repetition_penalty=1`, `max_new_tokens=30000`); temperature 0–0.3 for CAD,
  diagrams, charts and exact detail; 0.5–0.8 for natural scenes and photos to avoid loops.
- Output: the first `<svg …>…</svg>` in the text; parse it as XML; no match means "Incomplete SVG".

The pack keeps that card as `guide/model-card.md` (as written; packs README l.597). `assistant.md` would say:

- **Card**: Unlimited-SVG redraws one image take as an editable SVG (shapes, paths, real text). Best on logos, icons,
  title art, flat illustrations, diagrams; works on photos but heavy and painterly. Use before a code shot that draws,
  cuts, morphs or recolours a logo or title. No prompt.
- Settings: Detail Exact (temperature 0) for logos, text, diagrams; Loose (0.6) for photos and painted art.
- Good: flat colour, clean edges, text. Weak: gradients, fine texture, noise (long outputs, may stop at the cap).
- Speed and memory: phase 0 numbers. Pitfalls: a busy image can hit the length cap ("Incomplete SVG"; crop or use
  Loose); transparent areas become white.
- Recipes: `to-svg-logo` (Exact), `to-svg-art` (Loose). Then `make_code_shot` with the SVG take as an input.

## Scope

In: the pack (Mac + NVIDIA), SVG takes (format svg, poster PNG), Create tile and form, take result view (preview +
code), "To SVG…" on image takes (Gallery, take dialog, Magic and Timeline menus that already show image take items),
code shots taking an SVG input as `.svg`, Assistant and helm mcp through `run_workflow`, the release row.

Out (backlog unless the owner pulls them in): SVG uploads, an SVG editor, text-to-SVG, SVG on the Timeline as vectors
(the poster is used), batch tracing.

## Design

- **Pack** `runner_service/packs/unlimited_svg/` (native, as seedvr2): model.yaml (`family: unlimited_svg`,
  `media: [image]`, `runtimes.native.devices: [mps, cuda]`, one variant `dir: Unlimited-SVG`, `source` baidu/
  Unlimited-SVG pinned, MIT), `native.py`, `child/to_svg.py` (the card's code, device patched, streaming token count
  as progress), `workflows/to_svg.json` (`"action": "To SVG"`, `media: image`), `assistant.md`, `guide/model-card.md`,
  `licences/unlimited_svg.md`, `GOTCHAS.md`.
- **Stage** `to_svg`: params `source` (media, accepts image), `detail` (enum `exact` | `loose` → temperature 0 / 0.6),
  `max_tokens` (int, default 30000, 2000–30000). Outputs `svg: Svg`, `report: Text`. Phases: Load, Draw (n tokens),
  Check. `peak_gb` from phase 0.
- **Runner output**: the `output` node takes an `Svg` value: the runner **sanitises** it (drop `<script>`,
  `<foreignObject>`, `on*` attributes, `href`s that are not `#…` or `data:image/…`; parse with defusedxml), stores
  `<n>.svg`, and rasterises `<n>.png` (resvg-py, MIT) at the source take's size as the poster.
- **Take**: `kind: image`, `format: svg`; `width`, `height` from the poster; `bytes` of the SVG. Files serves `.svg` as
  `image/svg+xml` with `Content-Security-Policy: sandbox` and `nosniff`; the web shows it only through `<img>`.
- **Code shots**: an input pick of an SVG take copies `<n>.svg` into `inputs/<name>.svg`; `helm.json` inputs gain
  `format`. Cutline's and the built-in styles' GUIDE.md gain one paragraph: inline the SVG, draw with
  `stroke-dasharray`, cut with `clipPath`, morph between paths with equal point counts, recolour by `fill`.

## Contracts

API **1.153** (from 1.152; 1.151 and 1.152 went to alpha.13 rows 1 and 3):

- `openapi.yaml`: `TakeFormat` enum `[png, svg]` and `Take.format` (absent = png on image; never on audio or video);
  the take list filter `format`; Download offers `.svg` and `.png` on an SVG take.
- Registry: the `Svg` value type for the `output` node (registry.schema.json), fixtures
  `contracts/fixtures/registry/unlimited_svg.{nodes,workflows}.valid.json`.
- Messages: the runner's output event carries `format` (`evt.runner.*` output schema); `req.code.*` inputs carry
  `format`.
- Tools: no new tool. `get_take` returns `format`; catalog descriptions of `run_workflow` and `make_code_shot` name the
  SVG path.

## Assistant and helm mcp

- Assistant: `run_workflow` with `unlimited_svg/to_svg` and the take; the pack card says when; two recipes.
  `make_code_shot` inputs take the SVG take.
- helm mcp: `run_workflow`, `wait_run`, `get_take` (shows `format: svg` and the `.svg` key). One contract test: run
  the fake to_svg, then a code shot with it as input.
- Menu action id `take.offer.<workflow>.source.source` as every offer; the Assistant's screen actions list it.

## Right-click menu

"To SVG…" in the take section, after Upscale…, on image takes only (Gallery, take dialog, Magic, Timeline image
clips): it opens the To SVG dialog (Take, Detail chip, Run). Greyed "Not downloaded" when the weights are missing.
On an SVG take: "Download › SVG · PNG" and "Copy SVG" replace the image Download.

## Mac and NVIDIA fit

- **Mac** (superseded by phase 0: the runner's shared env, bf16, see "Phase 0 results"): own venv under `runner_service/envs/svg` (transformers 4.46.3 clashes with the runner's 5.23: a shown clash,
  so a separate venv is allowed), torch MPS, the child patched `cuda` → the run's device. bf16 on MPS may degrade
  (the sibling Unlimited-OCR fork runs fp32 on MPS): phase 0 measures bf16 vs fp32. Expected peak 8 GB (bf16) to
  15 GB (fp32) on the 64 GB Mac.
- **NVIDIA**: the same child on CUDA with bf16 (upstream's path). vLLM is faster but a second stack; not now.
  Untested until a GCP run (as seedvr2), listed in the backlog.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Spike: scratch venv, device patch, one logo and one photo on MPS, bf16 vs fp32, tok/s, peak, time; write numbers here. **Done 2026-12-08: shared env works, bf16 on MPS (see "Phase 0 results")** | 4 | MPS ops missing or bf16 broken (fallback: fp32, then vtracer) |
| 1 | Contracts: TakeFormat, Svg output, events, fixtures, API 1.153, `make contracts-check`. **Built 2026-12-08 (feat/image-to-svg)** | 6 | |
| 2 | Pack: model.yaml, native.py, child, workflow, sanitiser, rasteriser, assistant.md, guide, licence, echo fake, tests. **Built 2026-12-08** | 14 | Runaway outputs (cap and timeout) |
| 3 | Studio and files: take format, `.svg` serving with CSP, Download, uses offer. **Built 2026-12-08** (Download's buttons are phase 4) | 6 | SVG served unsafe |
| 4 | Web: Create tile and form, result view (preview, Code tab, Copy), "To SVG…" in menus, SVG badge | 12 | |
| 5 | Code shots: SVG inputs copied as `.svg`, `helm.json` format, style GUIDE paragraph | 6 | |
| 6 | Assistant + helm mcp end to end, contract test, release row, design system parts, full `make test` | 8 | |
| 7 | SVG style: the built-in code style **Vector** (alpha.13 row 31; see "SVG style" below) | 6 | Built ahead of 0-6 |
| | **Total** | **~62** | |

## Phase 0 results (2026-12-08)

**Verdict: the runner's shared env works** (transformers 5.23.0, torch 2.15.0, Python 3.14) with a source patch of
upstream's remote code; no own venv, transformers 4.46.3 not needed (not tried). bf16 on MPS is fine: same logo SVG
as fp32 (one arc written from another start point), photo output as good, 1.5x faster, half the memory. Use **bf16**.

Setup: scratch venv = the runner's site-packages (a `.pth`) + `addict` 2.4, `easydict` 1.14 (the only new deps;
everything else, einops, torchvision, safetensors, is already in the runner). Weights loaded from the T9 path, nothing
downloaded. Input as upstream: flatten alpha on white, `ImageOps.pad` to 2048 × 2048 grey, prompt `<image> SVG:`,
`base_size=image_size=2048`, `crop_mode=False`, `eval_mode=True`. Scripts and the diff: [65-spike/](65-spike/).

| Run (MPS, M5 Pro 64 GB) | Load | Total | Prefill | Tokens | Decode tok/s | MPS peak | RSS | SVG |
|---|---|---|---|---|---|---|---|---|
| Logo 512², bf16, greedy | 3–6 s | 5.2 s | 2.2 s | 171 | 56 | 15.2 GB | 1.0 GB | parses, 4 shapes, exact |
| Logo 512², fp32, greedy | 3 s | 13.6 s | 9.0 s | 171 | 37 | 29.3 GB | 20.6 GB | parses, 4 shapes, exact |
| Photo-like 768×512, bf16, greedy | 9 s | 70 s | 2.3 s | 3312 | 49 | 15.2 GB | 1.0 GB | parses, 12 shapes, gradients; one stray stroke |
| Photo-like 768×512, fp32, greedy | 3 s | 78 s | 4.0 s | 2573 | 35 | 29.3 GB | 20.6 GB | parses, 10 shapes |
| Photo-like 768×512, bf16, temp 0.6 (Loose) | 15 s | 58 s | 2.2 s | 3073 | 55 | 15.2 GB | 1.0 GB | parses, 13 shapes, cleanest |

MPS peak is `torch.mps.driver_allocated_memory` (the vision prefill at 2048² sets it; the same for both images).
Load is warm (T9, page cache); a cold first load reads 6.7 GB from the T9.

**What transformers 5 broke, and the patch** (`65-spike/patch.py` copies the 4 `.py` files into a run dir, symlinks
the rest, patches; 76 changed lines, `65-spike/tf5-mps.patch`):

1. `modeling_deepseekv2.py` imports `is_torch_fx_available` (gone): import removed, its `if` made `if False`.
2. v5 configs are dataclasses: `DeepseekV2Config.__init__` and its defaults are bypassed, so keys missing from
   config.json vanish (`hidden_act`, `rms_norm_eps`, `rope_theta`, `pad_token_id`, …): defaults restored as plain
   class attributes; `config.pad_token_id` read with `getattr`.
3. `use_mla: false` routes attention to transformers' own `LlamaAttention`, whose v5 signature differs: replaced by
   a 25-line local MHA (q/k/v/o, rope theta 10000 computed in forward, `Cache.update`, eager softmax).
4. v5 builds models on the meta device: buffers missing from the checkpoint come back as garbage (CLIP
   `position_ids` gave "index out of range"): computed with `torch.arange` in forward instead.
5. Cache API: `get_usable_length` → `get_seq_length`, `seen_tokens` → `get_seq_length()`, `get_max_length()` →
   `None`, `DynamicCache.from_legacy_cache`/`to_legacy_cache` dropped; `GenerationMixin` added to the CausalLM.
6. v5 `generate` hands full-length `position_ids` each step: sliced to the new tokens in
   `prepare_inputs_for_generation`.
7. `from_pretrained(state_dict=…)` with a path is refused in v5; plain `from_pretrained` loads the metadata-less
   safetensors fine.
8. `masked_scatter_` swapped for boolean index assignment (written while chasing 4; harmless, kept).

The device patch needs no source edit: in the child, `torch.Tensor.cuda` → `.to(device)` and
`torch.autocast("cuda", bf16)` → `torch.autocast(device, bf16)` (fp32: a null context).

**For phase 2**: ship the patched `.py` files in the pack (MIT), assembled at load into a run dir with the weights
symlinked (the T9 copy stays untouched). The SVG covers only the image's band of the padded square (photo: `M0 171H1024V853`):
set the `viewBox` from the pad (here `0 171 1024 682`). Upstream's `no_repeat_ngram_size=35` must be overridden to 0,
as the card does.

**Decision 3 (vtracer) does not trigger**: MPS works and a logo takes 5 s, far under 5 min.
**Decision 10 (cap)**: keep 30000 (a logo is 171 tokens, a simple photo ~3000; at ~50 tok/s the cap is ~10 min, the
stage timeout should allow ~12 min). Memory line for the card: ~15 GB (bf16).
**Open**: NVIDIA path untested (backlog, GCP run); a busy real photo near the cap not yet measured.

## Built: phases 1-3 (2026-12-08, branch feat/image-to-svg from alpha.11)

Owner's go-ahead (2026-12-08): "Approve, build it". Calls made while building, logged here:

- **The take's file is the PNG poster**; the SVG is `Take.svg {url, bytes}` (`takes.svg` jsonb `{key, bytes}`), not
  the main key. So every reader of an image (cards, thumbs, the Timeline, Magic, other workflows' image inputs, the
  runner's input fetch) reads the poster with no change; `bytes` and `content_type` are the poster's (the plan said
  the SVG's: the SVG's size is `svg.bytes`). Download's SVG · PNG reads `svg.url` and `url` (phase 4).
- **The stage's `source` is an `image` param**, not `media` with accepts image: that is what "Use in…" offers on image
  takes already (`ImageInput`), so the offer, `POST …/use` and the run's image fetch work unchanged.
- **Family `unlimited-svg`** (hyphen, as every other family: `minimax-h3`, `ace-step`), pack folder `unlimited_svg`,
  licence key `unlimited-svg`, workflow `to-svg`, kind `unlimited-svg/to_svg`; the fake `echo/to_svg`, `echo-to-svg`.
- **The Svg value** is `{svg, width, height}`; the output node sanitises (core/svg.py, stdlib ElementTree: a DOCTYPE or
  entity is refused outright, so no defusedxml) and rasterises with **resvg-py 0.5.0** (MIT, abi3 wheels for Mac,
  Linux and Windows, no system libs) at the take's size on white. resvg-py is a base dependency (the fake runner in
  Docker rasterises too).
- **addict and easydict ride on the torch extra**, not a fourth extra (tiny, pure Python; no sync command changes).
- **The vendored code**: the five `.py` files of the phase 0 patch in `packs/unlimited_svg/vendor/` (ruff skips it);
  each run builds a model folder in its temp folder (vendor copies + links to the weights folder's other files), so
  the weights folder (the T9) is never written; `HF_MODULES_CACHE` is the temp folder too.
- **Time**: the child stops drawing after 12 min (a StoppingCriteria) and the run fails Incomplete SVG; between
  progress lines the child may be quiet 10 min (a cold first load from the T9). Peak 15.5 GB (phase 0 measured 15.2).
- **Files**: an `image/svg+xml` object is served with `Content-Security-Policy: default-src 'none'; img-src data:;
  style-src 'unsafe-inline'; sandbox` (every other object keeps `sandbox`) and `nosniff`.
- **Tools**: none changed. `run_workflow`'s descriptions are at their 300-character caps, so the SVG path is named
  in the pack's card (model guides) and README only; `get_take` returns `format` and `svg` through the Take schema.
- **Measured through the pack** (MPS, bf16, the real child): a 512² logo 142 tokens, 5.8 s drawing, 15.1 s load (warm),
  15.22 GB peak, 3 shapes; the phase 0 photo-like scene at Loose comes back with its viewBox cut to the take's band
  and the poster lined up with the source.

Left for phase 4 onwards: the Create tile and form, the result view (preview, Code, Copy), "To SVG…" in the menus
(now offered under Use in › as `To SVG · <title>`), the SVG badge and Download › SVG · PNG; code shots copying an SVG
take as `.svg` (phase 5; `req.code.*` `format` not added yet); Assistant and helm mcp end to end, the design system.

## Built: phases 4-6 (2026-12-08, branch feat/image-to-svg-web from feat/image-to-svg)

Owner's go-ahead (2026-12-08): "Approve, build it". Calls made while building:

- **Create**: the template is titled **Image → SVG** (the action stays To SVG). Its form is Create's derived one:
  the Take in the composer, Detail and Length cap as tiles in Settings › Quality. The board's Exact / Loose chips in
  the composer would need Create's quick-value chips (music and sound only today) opened to other workflows: left
  open. "~1 min · 8 GB" is not shown (Create's own estimate line covers it when the plan answers).
- **To SVG…** is the image take's To SVG offer lifted out of Use in (`splitOffers`, as audio's Repaint…), after
  Upscale… in the Gallery and after What went in in Create; it opens Create's form with the take (no dialog of its
  own: the form is the board's To SVG dialog, with Run). Never on an SVG take. Not greyed "Not downloaded" in the
  menu (an offer carries no install state); Create's form shows Get / Not downloaded as for every template.
- **The SVG view** is a take dialog (`openTakeDialog({svg})`), opened by Full screen (menu, panel button, F) on an
  SVG take: Preview (the `.svg` through `<img>` on a checker), Code (read-only), Original; "Exact · 18 KB", Copy SVG,
  Download ›. Tokens and time are not on its line (the report is the run's, not the take's). Use in › stays in the
  take's menu and panel, not the view's footer.
- **Copy SVG** and **Download › SVG · PNG** reach every menu that uses `takeActions` and a Download row (Gallery,
  Create; Magic and the Timeline get Copy SVG where their takes carry `format`).
- **Card states**: a drawing run's strip tile reads "1,290 tokens" (a share of the 30k cap said ~0%); one cut off
  reads "Incomplete SVG", its tip "Incomplete SVG · try Loose or crop", Retry in its menu. Stop is the run's own.
- **Code shots** (phase 5): studio copies an SVG take's `.svg` (`svg->>'key'`) as `in/<name>.svg`; code_service already
  names the bundle file by the key's extension, so `inputs/<name>.svg` and helm.json's path say the format: no
  `format` field in `req.code.*` or helm.json (the plan's field dropped as not needed). Cutline's and Free's GUIDE.md
  gain the paragraph (inline, `stroke-dasharray`, `clipPath`, morph, `fill`).
- **Assistant and helm mcp**: unchanged tools; `run_workflow` with `use` runs it (contract test), `get_take` shows
  `format` and `svg`. A code shot with an SVG input: test_code_writer (serial).
- **Design system**: TakeDialogs, ContextMenu, TakeCard, TakeTile pages and the README (repo and artifact); the
  ContextMenus board gains frame 30.

## SVG style (phase 7, built)

A code style that animates an SVG, efficiently (owner, 2026-12-08, asked "will i be able to animate svg?", then "make
on style in code video svg anime that does this efficiently"). Built: `plugins/code-styles/styles/vector/` (GUIDE.md,
vector.js, index.html, Inter, thumb and loop rendered from an original test mark, `runner_service/tests/code/mark.svg`),
listed in plugin.json before Free; `code_styles` and `make_code_shot` (Assistant and helm mcp) list it from the
registry with no code change.

- Input `mark` (accepts image): the first `.svg` input; a PNG, JPEG or WebP is one part shown as itself; none, the
  title as vector type (a part a letter, a group a word). Until phase 5 copies an SVG take as `.svg`, only a bundle
  that already holds an `.svg` (the writer's own, or a test) gives it vectors.
- Options: Motion (Draw, Assemble, Morph, Pop), Colour (Keep, Mono, Palette), Palette (Paper, Night, Blueprint),
  Tempo, Size. Cues `hit`, `pop`, `land`.
- Efficient by design: `setup()` parses once (DOMParser, sanitised: no scripts, `on*`, SMIL, `foreignObject`, links
  out), lays it out hidden once to bake each leaf's computed styles and whole transform into one flat clone, samples
  each outline once into a `Float32Array` (24-96 points), caps animated parts at 240 (the smallest past that move as
  one); `render(t)` only writes attributes on cached nodes, and only the ones that changed.
- Measured (Mac, one worker, 5 s at 1080p24 through `packs.code.code.render`): Vector 44.8 ms a frame (the 6-part
  mark), 45.0 (a 1,500-path SVG, Draw), 37.2 (the same, Morph); Cutline 46.1, Wordbeat 36.7. Script a frame under
  0.3 ms at the cap: the frame's cost is the browser's paint and the screenshot.
- Found: an SVG page on the Mac's GPU raster can keep an earlier frame's edges (partial raster; up to 13/255 on 500
  px, same DOM). The render and the check now launch with `--disable-partial-raster` (every style); all four
  motions repeat exactly on Metal.
- Left open: a clip, mask or filter on a `<g>` above a part is dropped (on the part itself it is kept); Morph between
  subpaths draws bridges until the hand-over; the pack's version stays 1.1.0.

## Open points

1. **Model.** **A Unlimited-SVG** · B OmniSVG 1.1 4B · C StarVector 1B · D vtracer only. Default **A** (structured,
   any image, MIT, on disk).
2. **Mac runtime.** **A own venv with transformers 4.46.3 and a device patch** · B port the remote code to the
   runner's transformers 5 (one venv, more patching, breaks on upstream updates) · C the MLX port (repo not found,
   unverified). Default **A**.
3. **Fast trace mode (vtracer).** **A not now; only if phase 0 shows MPS fails or takes over 5 min a logo** · B add
   it as Detail "Trace" now (+4 h). Default **A**.
4. **Where an SVG lives.** **A image take with `format: svg` and a PNG poster** · B a new take kind `svg` (every
   switch on kind changes). Default **A**.
5. **Detail chip.** **A Exact (0) / Loose (0.6), Exact by default** · B a temperature number · C hidden, always 0.
   Default **A**.
6. **Menu place.** **A top level "To SVG…" after Upscale…** · B only under Use in ›. Default **A**.
7. **Own tool.** **A none, `run_workflow` covers it** · B a `to_svg` tool in the catalog and helm mcp (+3 h).
   Default **A**.
8. **Code view.** **A read-only code with Copy** · B editable code with live preview (+8 h). Default **A**.
9. **SVG uploads** (user's own .svg into Gallery, sanitised). **A backlog** · B now (+4 h). Default **A**.
10. **Length cap.** **A 30000 tokens (upstream), stop button, "Incomplete SVG" error** · B 12000 for speed. Default
    **A**; phase 0 may lower it if a logo is short anyway.
11. **Release.** **A alpha.13 row 2** · B later. Default **A**.

## Decided by the owner

1. Model: **Unlimited-SVG** (owner, 2026-12-08: "Unlimited-SVG"). OmniSVG, StarVector and vtracer-only not picked.
2. Mac runtime: **the runner's shared env first**, with a device patch; its own venv only if phase 0 shows a real
   clash on transformers 5 (owner, 2026-12-08: "yes try shared first"; their rule: one env, own venv only on a shown
   clash). Porting upstream's remote code wholesale not picked.
3. vtracer trace mode: **only if needed**, when phase 0 shows Unlimited-SVG fails on the Mac or takes over 5 min a
   logo (owner, 2026-12-08: "Only if needed").
4. Where an SVG lives: **an image take with `format: svg` and a PNG poster** (owner, 2026-12-08: "Image take + svg").
   A new take kind not picked.
5. Detail chip: **Exact (0) / Loose (0.6), Exact by default** (owner, 2026-12-08: "Exact / Loose").
6. Menu place: **top level "To SVG…" after Upscale…** (owner, 2026-12-08: "Top, after Upscale").
7. Own tool: **none; `run_workflow` covers it** in the Assistant and helm mcp (owner, 2026-12-08: "Reuse run_workflow").
8. Code view: **read-only code with Copy** (owner, 2026-12-08: "Read-only + Copy").
9. SVG uploads: **backlog** (owner, 2026-12-08: "Backlog").
10. Length cap: **30000 tokens**, Stop button, "Incomplete SVG" error; phase 0 may lower it (owner, 2026-12-08:
    "30000 tokens").
11. Release: **alpha.13 row 2** (owner, 2026-12-08: "alpha.13").
12. An SVG style for code shots: **Vector**, built now (owner, 2026-12-08, after "will i be able to animate svg?": "make
    on style in code video svg anime that does this efficiently"); alpha.13 row 31.
