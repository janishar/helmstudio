# helmstudio — docs

Status: revision 5 · 2026-11-14 · reviewed against the Qwen Image and LTX code, audited for redundancy; agent-powered pipelines on LangGraph; microservice architecture after the oralab reference

A complete rewrite of helmstudio. Every studio is broken into typed, composable
**stage nodes**. A workflow (a small graph of nodes) is the only thing that
runs; it renders either as a **Studio** (a modern, generated creative UI) or as
a **Graph** (the same document on a node canvas). Everything it makes lands in
the **Gallery**, which is where content is shared and reused. Models are
described by config, including what LoRAs they accept. Apple Silicon (MLX and
PyTorch MPS) and CUDA are both first class. It is a multi-user, self-hosted
system of Go and Python services (section 17).

## Design system

[design-system/](design-system/README.md) is the reference for every UI element: tokens in all seven themes, type, spacing, radius, components with previews, the card looks and the right-click menu. It is a copy of the [helmstudio Design System](https://claude.ai/artifact/ACz7ZcQyjdZ6NVFZc95Rk9); change both together (owner, 2026-11-27).

## Framework plan

Section numbers (§) are stable across files. Each topic has one owning section;
other sections point to it rather than restate it.

| File | Sections | Owns |
|---|---|---|
| [Overview](plan/00-overview.md) | §1, §2, §3 | Decisions, lessons from the old code, principles |
| [Concepts](plan/01-concepts.md) | §4 | Every noun, port types, node kinds |
| [Model config and nodes](plan/02-models-and-nodes.md) | §5 | Model YAML, stage code, packs, `when` / `requires` |
| [Inside a runner](plan/03-runtime.md) | §6 | Execution, cache, memory, loading, LoRA |
| [Workflows, batches and pipelines](plan/04-workflows.md) | §7 | Workflow document, presets, batches, pipelines |
| [UI](plan/05-ui.md) | §8 | Navigation, screens, widgets, visual language |
| [Platform services](plan/06-platform.md) | §9 | Gallery hub and take actions, models and weights, import |
| [Repository layout](plan/07-repo-layout.md) | §10 | Folders, service isolation |
| [Milestones and testing](plan/08-milestones.md) | §11 | The only milestone table |
| [Out of scope and risks](plan/09-scope-and-risks.md) | §12, §13 | Everything not in v1 |
| [Elements and Looks](plan/10-elements-and-looks.md) | §14 | Library items in use |
| [Timeline](plan/11-timeline.md) | §15 | Sequences, directing shots, export |
| [Agent-powered pipelines](plan/12-agents.md) | §16 | LangGraph engine, agent nodes, talking to LLMs, memory |
| [Service architecture](plan/13-services.md) | §17 | Services, users, databases, messaging, dispatcher, deployment, contracts |
| [Dependencies](plan/14-dependencies.md) | §18 | Version pins, what moves together, how they stay current |
| [Voices](plan/15-voices.md) | §19 | Qwen3-TTS and ZONOS3 packs, saved voices, dialogue, audio takes (a plan, not in a milestone) |
| [MCP server](plan/16-mcp.md) | §20 | `helm mcp`: the platform as MCP tools for agents (built 2026-11-22; how to use: [guides/mcp.md](guides/mcp.md)) |
| [NVIDIA quantized path](plan/17-nvidia-quantized.md) | §21 | Community FP8 / int8 variants for NVIDIA hosts (M9) |
| [In-app assistant](plan/18-assistant.md) | §22 | An AI assistant panel that works every screen, confirms costly actions, sees takes (a plan, not in a milestone) |
| [ltx studio features](plan/19-ltx-studio-features.md) | §23 | The new ltx studio options in the LTX pack: distilled actions, NAG, float16, audio relay, adapters, DFR detail, bindings, Refine details and Deblur, SDR to HDR; what is left out and why (a plan, not in a milestone) |
| [H3 options and optimised uploads](plan/20-h3-options-and-uploads.md) | §24 | MiniMax H3 presets, chaining from a frame, Mac speed controls, replacing a video reference's sound, NVIDIA quality and flow shift; the 8-step Turbo LoRA as an optional add-on with a Turbo preset; the browser optimising every media upload (images, audio, and new video uploads) before storage (a plan, not in a milestone) |
| [Sessions and clean-up](plan/21-sessions-and-cleanup.md) | §25 | Rename and delete a session, auto-name an untitled one with the model the admin picks (Admin › AI agents); delete takes on Create and failed or stopped runs (a design for the owner to approve, not in a milestone) |
| [Thumbnails](plan/22-thumbnails.md) | §26 | One WebP thumbnail per image and video take (short side 512 px) made where the take is made or by a runner thumbs job, a backfill, the sweep removing it; lists load it, viewers the full file (a design for the owner to decide, not in a milestone) |
| [Timeline tools](plan/23-timeline-tools.md) | §27 | Editing tools on the Timeline (Select, Trim with ripple / roll / slip / slide, Blade, Range, Overwrite), snapping, J/K/L, zoom from the whole sequence down to single frames with a filmstrip and waveform that grow with it, five UI options on the TimelineTools board (option B; built 2026-11-23: the ops, linked clips and markers in API 1.50, the tools, zoom, J/K/L, filmstrips and waveforms; not in a milestone) |
| [Timeline edit API](plan/24-timeline-edit-api.md) | §28 | `POST …/timelines/{id}/edits`: named ops applied by studio with dry run, diff and per-op errors on a required revision; revision history and restore; an agent view and frames at a time; `show_timeline` / `try_timeline_edit` / `edit_timeline` / `restore_timeline` tools for helm mcp and the CLI; the web editor saves its ops through it (first slice, today's ops, built 2026-11-23) |
| [Provider presets](plan/25-provider-presets.md) | §29 | Presets for model providers in a data file (`contracts/providers/presets.json`: DeepSeek, OpenAI, Anthropic, Gemini, OpenRouter, Groq, Mistral, Ollama, LM Studio, llama-server): a Preset picker that fills the form, Fetch models from the preset's or saved URL, the key file's found or missing status; the AI agents tab's Edit fix (decided by the owner 2026-11-23, API 1.51, built 2026-11-23) |
| [Provider keys](plan/27-provider-keys.md) | §31 | Paste a provider's API key in Admin › Model providers: studio asks pipelines, which checks it on the provider's `/models` (refused keys are not saved; could not check: Save anyway) and writes `deploy/secrets/providers/<name>` (temp + rename, 0600); never read back; Replace key and Remove key (decided by the owner 2026-11-23, API 1.52, built 2026-11-24) |
| [Provider models](plan/28-provider-models.md) | §32 | The Models box in Admin › Model providers becomes a list loaded from the provider (auto when the key is Found, Refresh), one Default, custom names, and a thinking level per model (Off / Low / Medium / High, or On / Off, only where the model has it; rules and wire mapping per preset in `presets.json`, sent by pipelines with a fallback); layout A · Rows picked by the owner from the ProvidersModels board (API 1.53, built 2026-11-24) |
| [Assistant thinking](plan/29-assistant-thinking.md) | §33 | While the Assistant's model thinks (its level is not Off, or it always thinks), the drawer's header chip reads "Thinking… 8 s" (seconds counting up) in place of Working; live only, never the thinking text; `AssistantStatus.thinks` (decided by the owner 2026-11-24, API 1.54, built 2026-11-24) |
| [The cats](plan/30-cats-easter-egg.md) | §34 | Easter egg: double-click the rail logo and two original cats (a white she-cat with an `--a2` collar, a black tom with an `--a1` bell) cross the bottom of the content area in one of four random scenes (nose boop, yarn chase, stretch, nap), 7–8 s, then leave; overlay above everything with pointer-events none, a still pair for reduced motion, inline SVG only, web only (decided by the owner 2026-11-24, board drawn) |
| [Mac app](plan/31-mac-app.md) | §35 | A standalone prototype: `helmstudio.app` (Electron) with Colima inside (its own VM, not system-wide), our images pulled from GitHub's registry, make-secrets and uv for the native runners, all set up on first open; menu-bar item, quit keeps it running, Quit stops all; essential checks only (decided by the owner 2026-11-25) |
| [Assistant first-class](plan/32-assistant-first-class.md) | §36 | alpha.4 draft: the Assistant gets its own page with every setting moved from Model providers and AI agents, setup in one flow, always in the dock, and a first-launch setup message |
| [Assistant one place](plan/33-assistant-one-place.md) | §37 | alpha.4 draft: every AI agent setting on the Assistant page as tabs (Chat, In pipelines, Providers, Plugins); Admin keeps Users, Hosts, API keys |
| [Release builds](plan/34-release-builds.md) | §38 | alpha.4: release images for Intel/AMD and Apple Silicon by GitHub Actions; one compose.yml for Windows and Linux with Docker |
| [Host memory auto](plan/35-host-memory-auto.md) | §39 | System › Hosts: Memory budget Automatic (the Mac's GPU limit when set, else RAM minus the default reserve) or Custom (today's reserve); `reserve_mode` on host settings, `gpu_limit_gb` on `machine` (asked by the owner 2026-11-26, board drawn) |
| [Drawer move, Create popups](plan/36-drawer-move-create-popups.md) | §40–41, §43 | alpha.5 items 3, 10 and 17: the Assistant drawer floats anywhere by its top bar and docks back on the right (Assistant frames 29–30); Create's size and length chips edit in popups, one sliders button opens all settings on the right, closed by default (Text to video frames 1–6); our own right-click menus app-wide, text fields keep the browser's (Right-click menus frames 0–6) (asked by the owner 2026-11-26, boards drawn) |
| [Magic concept](plan/37-magic-concept.md) | §37 | alpha.6 (owner, 2026-11-26: "move magic in next alpha release"): a new screen of parallel lanes where every block is a node with a preview, a standard generation request per kind, Send to Timeline; not scheduled |
| [Create: Music and Sound](plan/38-create-music-sound.md) | §44 | alpha.6 item 6 (owner, 2026-11-27: "approved, build it"): Music (ACE-Step 1.5 2B and XL, MiniMax Music 3) and Sound (Stable Audio 3 Small-SFX, MMAudio from text or a video) as Create kinds; a sound class (music, sound, voice) on audio takes, stereo Audio, span on audio, offers by class, a mux job; four torch packs; phases P0–P6 and M, packs in parallel in their own worktrees |
| [Magic](plan/39-magic.md) | §45 | alpha.6 item 5 (owner, 2026-11-27: "can we develop the magic screen in parallel?"): the build of plan 37: boards as documents edited by ops (try then apply), the standard generation request in studio from the packs' registry `standard` blocks, the GPU estimate and the ask above the limit, Send to Timeline as a new sequence (fades and wipes baked); phases A–H, the page shell and lane editor in parallel with plan 38, Music and Sound waiting for it |
| [Model folders](plan/40-model-folders.md) | §46 | alpha.6 item 7 (owner, 2026-11-27: "mac default, ask which copy, approved build it"): several model folders per host in priority order (a Mac folder and the T9), the first folder that has a model wins, falling back when one is unplugged; downloads to the Mac folder by default; Delete asks which copy; the Models page edits the list; phases P1–P6, API 1.78.0 |
| [Audio fades](plan/41-audio-fades.md) | §47 | alpha.6 row 82 (owner, 2026-11-28, decided one by one): fades in and out per audio clip and Magic sound block, crossfades by running cues longer (a dip for older takes), ducking music under voice (on in Magic, off on the Timeline); boards first |
| [Listen and watch](plan/42-listen-and-watch.md) | §48 | alpha.6 row 83 (owner, 2026-11-28, decided one by one): the look tool gets a 12 to 16 frame grid and ffmpeg facts; a listen tool asks Qwen3-Omni (Q8 GGUF on the T9, llama.cpp; Qwen2.5-Omni-3B fallback) about a take, with a Qwen3-ASR transcript; small models moved to the T9 |
| [Magic canvas](plan/43-magic-canvas.md) | §49 | alpha.8 row 6 (owner, 2026-11-29, decided): change a board's size and fps after it is made; fit by center crop, fit width or fit height; old shots stay, fitted and scaled up; any fps, takes retimed when placed |
| [Revoice](plan/47-revoice.md) | §53 | alpha.9 row 26 (owner, 2026-11-29: "plan revoice as a feature in helmstudio"): new voices on a video take, timing kept; speakers found by DiariZen, voices changed by Seed-VC v2 in a `revoice` runner pack (native env, a child venv); Gallery first, then Magic and the Timeline; board docs/mock/Revoice.dc.html (a plan, not built) |
| [Upscale](plan/48-upscale.md) | §54 | alpha.9 row 28 (owner, 2026-11-30: "plan to use 3b as default and 7b when choosen. but how will it fit in h3 workflow"; "use the comfyui then clone when installed"): Upscale… on any video take with SeedVR2 3B (default) or 7B, sound copied back; Magic's Draft, then upscale (H3 at 864×480, then upscaled to the canvas: about 11 min a shot instead of 20); a `seedvr2` runner pack (native env, a child venv running core ComfyUI cloned at install); board docs/mock/Upscale.dc.html (a plan, not built) |
| [Production on this Mac](plan/26-production.md) | §36 | Compose project `helmstudio-prod` next to the dev stack: the base file plus `prod.yml` only (no fakes, no Echo), its own ports (Kong 8400), network, volumes, image tag and fresh secrets (`deploy/secrets-prod`), restarts, log caps, memory limits, the owner's admin; `make prod`, `make runners STACK=prod`; server deployment later (decided by the owner 2026-11-25) |
| [alpha.11 fixes](plan/58-alpha-11-fixes.md) | §58 | The six fix rows of 0.1.0-alpha.11 (owner, 2026-12-04: "create a new fix branch and plan fixes"), on branch `fix/alpha-11`: A2 add clip, the cache hit rate, the Assistant's delete, long exports, the export dialog's scroll, vertical media's aspect; scout corrections, phases, gates and the open points (plan; all six rows built 2026-12-05 — rows 1, 5, 6, 8, 9 with API 1.132, 1.133 and 1.134, rows 1 and 8 web-only, row 7 runner-only; review fixes API 1.135) |
| [Code shots](plan/59-code-shots.md) | §59 | Video drawn by code, the lemo-opuscar way (owner, 2026-12-06: "plan the feature"): the AI writes a page with `render(t)` in a locked-down code workspace service in the VM, the AI may run Python, Node and esbuild there in a sandbox; a new light `code` runner env on the Mac draws it in parallel, resumable chunks in headless Chromium and ffmpeg makes the take; up to 20 min, 4K, 60 fps; 3D from the start; Create first (Code in the picker, styles, Stills first, phase chips, Edit), Magic later (plan 60); style packs as a plugin kind, five of our own built in; phases 0–6 about 127 h (approved 2026-12-06, alpha.11 row 14; phase 0 spike done, [poc](research/code-shots-poc.md)) |
| [Export settings](plan/61-export-settings.md) | §61 | Export presets (Match sequence, YouTube 1080p and 4K, Reel 9:16, ProRes master) and seven chips (video H.264 / HEVC / ProRes 422 HQ, size, frame rate, quality, AAC, In–out, Runs on); API 1.140; the Assistant and helm mcp take a preset; alpha.11 rows 10 and 25 (owner, 2026-12-07: "Approved, build it") |
| [Redesign](plan/62-redesign.md) | §62 | The 16 approved Redesign boards built (owner, 2026-12-08: "approve all redesign", "Yes, build it"; alpha.12 row 16): step 0 updates the original boards and the design system from the After frames, then P1 foundations (tokens, rail, buttons, dialogs, toast, states), P2 menus and cards, P3–P10 by area (Gallery, Create, Settings and Models, Magic, Timeline, Pipelines, Assistant, Mac app); about 1,010 h; 26 open points with defaults |
| [alpha.12 next](plan/63-alpha-12-next.md) | §63 | Rows 2, 3, 4, 5, 18 and plan 62's gaps still needed (owner, 2026-12-08: "2, 3, 4, 5, 8 if still needed in redesign, 9", "Take all defaults"): memory gate on a running server, code shot Effects line, true transitions in Magic Play, Star anywhere, Assistant attaches audio, text and PDF, G12/G17/TD1/TD2/Settings ids; about 40 h |
| [Mixer](plan/64-mixer-candidate.md) | §64 | Scheduled for alpha.13 row 7 (owner, 2026-12-08: "plan our mixer for the next alpha"): a Mixer page next to Magic, its layout ported from milimomusic (Apache-2.0; Matchering GPL left out) on our tokens; channel strips, pan, solo, 3 effects, master loudnorm, automation, ffmpeg mixdown, htdemucs stems; about 190 h; 10 open points with defaults |
| [Image → SVG](plan/65-image-to-svg.md) | §65 | alpha.13 row 2 (owner, 2026-12-08: "yes Image → SVG"): Baidu Unlimited-SVG as a native pack (Mac MPS via its own venv and a device patch, NVIDIA), SVG takes as image `format: svg` with a PNG poster, an Image → SVG Create tile, "To SVG…" on image takes from the existing offers, SVG inputs to code shots; model table (OmniSVG, StarVector, vtracer, potrace); board ImageToSvgBoard; about 56 h; 11 open points with defaults |
| [Mixer: Regenerate part](plan/66-mixer-regenerate.md) | §66 | alpha.13 row 37 (owner, 2026-12-08: "do it now"; planning only): Repaint, Cover and New take on a stem by repainting the source song, splitting again and swapping in the range as its own clip with versions and A/B; Stem only as a test option; Lego (ACE-Step base checkpoint) as a later phase; board MixerRegenerateBoard; about 78 h (+26 h Lego); 10 open points with defaults |

## Guides

| Guide | For |
|---|---|
| [helm mcp](guides/mcp.md) | Using helmstudio from Claude Code or Claude Desktop: set-up, the tools, which ones ask first |
| [Mac app](guides/mac-app.md) | helmstudio for Mac: first open, the menu bar, Quit, the MCP with the app |
| [NVIDIA on Linux](guides/nvidia-linux.md) | Linux or Windows (WSL2) with an NVIDIA card: the driver, uv, SGLang, make runners-nvidia |
| [Release checklist](release/checklist.md) | The steps for every release, first for 0.1.0-alpha.1: gates, clean-room install, hygiene, versions, artifacts, README and docs site |

Proofs of concept in the repo: [Revoice and Upscale, 2026-11](research/revoice-upscale-poc-2026-11.md) (the models tried for plans 47 and 48, their results on the Mac, licences, the owner's decisions); [Code shots, phase 0](research/code-shots-poc.md) (plan 59's spike: render speed, workers, memory, stills in the VM, the sandbox and escape checks).

Research notes (`docs/reference-notes/`) stay on the owner's machine and are not published; links to them from the plan
work only in a local checkout.
