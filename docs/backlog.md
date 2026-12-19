# Backlog — things to consider later

Notes from the owner while using the app. Not scheduled; each is picked up when its area is next worked on.

## Model packs

- **Done (checked 2026-12-15): the yue2 pack (plan 69, alpha.14 row 6; length cap plan 75); ACE Music is now the default song model (plan 81).** **YuE2-3B** (m-a-p/YuE2-3B, Sep 2026; asked 2026-12-09 for songs over 5 min): tops its makers' own song bench
  (6.73 vs MiniMax Music 3 6.28, ACE-Step 1.5 6.01) but more lyric errors (8.4 % vs 6.3 % / 7.5 %), documented only
  to about 5 min with no extension, no voice reference, a 24 GB NVIDIA GPU; Mac (MPS) "acceptance still pending".
  Weights CC BY-NC 4.0 (creators may sell outputs). Revisit when its Mac path is accepted or an NVIDIA host exists
  (GCP gone, 2026-12-09). Prompt guide: its repo's docs/generation.md.

- **ZONOS3 and Qwen3-TTS voices**: became M8 "Voices" (owner, 2026-11-21); see [plan 15](plan/15-voices.md).
- **FLUX.3 Klein** (moved out of M7 by the owner, 2026-11-19). An image family on torch; plan §13 risk 6 notes it
  needs torch 2.15 and diffusers git-main, which moves with the torch env's pins (docs/plan/14-dependencies.md).
  Alternative source: the old iris studio (`~/GenAI/iris-studio`) runs FLUX.2 Klein, FLUX.3 Image Klein and Z-Image
  natively through the `iris` binary (iris.c, Metal); if M7 pack 3 adds a runner path for a native binary (h3.c),
  iris can reuse it.
- **Wan 2.2 on MLX** (moved out of M7 by the owner, 2026-11-19). A second video family in the mlx env.
- **LTX studio features not built now** (owner, 2026-11-22; plan 19 §23.11): Deblur and Refine details
  (control-video IC-LoRAs; Deblur already on the Mac), SDR to HDR (HLG master, EXR, preview; needs an API version),
  the diffusion decode for Detail, spatial upscalings 2, temporal upscalings (48 fps) and distilled extend's anchors.
- **MiniMax H3 options not picked** (moved to alpha.18 and back, owner 2026-12-15: "9 back to backlog") (owner, 2026-11-22, from the h3c-studio parity audit; the picked ones are being
  designed): live preview while rendering (h3 `--show --preview-mode estimate`, all-frames preview, saved previews to
  scrub; Mac only, about 2-4 days); keeping H3 loaded between runs (h3 REPL or a warm SGLang; against today's unload
  rule); more aspects (4:3, 3:4, 2:3, 21:9), Match input and the first-frame aspect warning (every family); memory
  options (SSD streaming, zero-copy off for external drives, Qwen prefetch); `--ref-image-size match|max`; prompt
  scaffold and history, a per-phase timing view, browser notifications when a run ends.
- **LTX on NVIDIA from Create** (owner: backlog, 2026-11-22). The NVIDIA path works (VM renders 2026-11-22:
  distilled-fp8 t2v 91 s, dev-int8 a2v 216 s; docs/mock/checks/m9/ltx/), but the LTX workflows are `env: mlx`, the
  torch runner publishes none of them, and studio only sends a run to a host with the workflow's env, so Run on
  NVIDIA cannot run LTX from Create. Fix: a workflow runs on whichever env a host serves its pack in (env picked per
  host by the family's runtime), with the MLX-only nodes (ltx/lora-stack) spliced out on torch, as the registry's
  memory plan already does (e4a32e8). Contract change first (Several hosts eligibility, Workflow.env). The VM check
  used two owner-data copies set to env torch.
- **MiniMax H3 Turbo 4-step LoRA** (owner: backlog, 2026-11-22; the 8-step v1.2 is the one checked for a build: plan 20 24.11).
  lightx2v/Minimax-h3-Turbo `minimax_h3_fl2v_turbo_4step_v1.3_768p_bf16` (and `ref2v_turbo_4step`): shift 6 (h3.c
  needs an override), alpha 8/128 from metadata, separate FL2V and Ref2V files, regression reports on v1.3. Mac spike
  at 864x480: denoise 31 s vs 45 s for the 6-step draft, same total (the CPU merge adds ~14 s), a little softer.
  Spike notes: route B (h3.c merges at load with stochastic rounding; SGLang `--lora-path`), merged files are a no-go.
- **LTX Enhance prompt** (owner: "Not now", 2026-11-22). LTX has no enhance step. On NVIDIA the vendored ltx-core
  has a Gemma 4 enhancer for 2.5 (`enhance_t2v` / `enhance_i2v`, gemma4 system prompts), no new download; check the
  DmitryDB int8 text encoder can generate. On the Mac the ltx-2-mlx port enhances only 2.3 (Gemma 3).

## Deployment

- **Production deployment (plan 26)** (owner, 2026-11-23: "add in tasks"). Production on this Mac is built
  ([plan/26-production.md](plan/26-production.md): `make prod`, no fakes); what is left is the server deployment. Plan it
  with the owner's answers first (who uses it: just the owner, a team or the internet; where it runs: this Mac, a home
  server or a cloud VM, with the Mac runners and GCP as GPU hosts). Shape: the base compose without `fake.yml` (a
  check that no fake service or echo workflow is offered), fresh production secrets from `.tools/make-secrets`, a
  domain and HTTPS in front of Kong (NATS and S3 private or tunnelled), the admin account, releases by tag with
  migrate, health checks and rollback, logs. The owner's `oralab-deploy` skill covers a one-VM compose beta.
- **Windows support** (owner, 2026-11-25: "Windows support add to future features"). Today: Apple Silicon Macs and
  Linux NVIDIA hosts only; the Mac app is macOS only. Likely path: the stack in Docker on WSL2 (the Makefiles and
  shell scripts run inside WSL2), and a Windows PC with an NVIDIA card as a GPU runner inside WSL2 (CUDA in WSL), set
  up like a Linux NVIDIA host. Needs: amd64 images (see Multi-arch images below), a test run on a real Windows
  machine, fixes for what breaks (paths, line endings, host.docker.internal, ports), and a short Windows setup page
  in the docs. A native Windows app is a later step, if ever.

## Checks and hardening

- **Moved to alpha.18 row 13 (2026-12-15).** **Playwright e2e** (`make e2e` on the test stack; Chromium is installed): moved from alpha.13 row 5, the real user test
  covers it for now (owner, 2026-12-09: "can we reduce the full check we are doing the real user test").

- **Robust check pass: done 2026-11-19** (after M7). Security review across M7, 79 take-isolation contract tests,
  every golden on MLX 0.32.4 and 0.32.2, the MiniMax GPU paths, web component and end-to-end tests (`make e2e` in
  web_service, test stack only), every screen against its board, and the M6 hardening (a NATS account per host with
  connection, subscription, payload and consumer caps; an S3 policy per host with no delete or list). Left open:
  - a host's S3 key can still read every owner's inputs and overwrite outputs: close with per-run credentials or
    presigned URLs from studio;
  - NATS has no publish rate limit, so a host can still flood its own event subjects within the caps; a hostile host
    can fill the 1000-consumer cap on KV_cancels until an admin deletes its consumers;
  - small runner notes: ffmpeg on user files runs with the runner's full environment (NATS and S3 secrets); the h3
    prompt is visible to other local accounts through ps; a media take is held in memory (up to 1 GiB);
  - GPU paths not run: MiniMax H3 Image with 16 references or large references; H3 video references at 1 MP or 15 s;
  - screens left as built until the owner decides: the Gallery "This project only" chip and search placeholder; the
    Pipelines list extras (New pipeline / Rename / Delete; four batches with "All batches"); no landing page (Landing
    board, not in a milestone).
- **Flaky contract test** `tests/test_queue.py::test_round_robin_between_users` (seen 2026-11-21 and -22, passes on
  rerun): a queued run's `position` can go back up by one (…5, 4, 5) while runs are released, so the count races with
  release or retry. Unrelated to the work it failed under; fix the position count, then drop this line.
- Two web unit tests fail now and then in the full `make test` run and pass alone (2026-11-29, seen three runs in a row): tests/components/search-lists.test.tsx "revoked keys hide behind Show revoked" and tests/components/assistant-models.test.tsx (the Models screen's Download / Delete cards). Likely a findBy timeout under 129 parallel workers; give them a longer wait or await the list before the text.

## Plugins (later kinds)

- **Library packs** (owner, 2026-11-25: "i like Library packs only for now add in future features"): installable
  content plugins: starter voices, looks (film, camera, colour, lighting presets), element presets, e.g. a
  "Film noir looks" pack. A new plugin kind after v1 (model providers and Assistant tools, alpha.2 item 33). Other
  kinds discussed and not taken for now: model packs, a dev and test pack (Echo and the fakes), pipeline nodes,
  provider presets, UI plugins.
- **Effects packs** (owner, 2026-11-27: "note future feature: effects pack (plugins) on a video generated/uploaded,
  effects like depth map, background change, cloth change, character swap, etc"): installable effects that act on a
  video take, made or uploaded: a depth map, background change, clothing change, character swap, film grain, halation (halo) and more (owner, 2026-11-27: "effect - film grain, halo"). Each effect
  makes a new take (the source stays), offered from the take's Use in and right-click menu, in Create, the Gallery,
  the Timeline and Magic (effects are already badges on Magic blocks, plan 37 decision 6). Not scheduled; needs its
  own plan, models and board.

## Product

- **Prebuilt h3 and zonos3 for the release build** (~9 min per release saved): dropped (owner, 2026-12-09: "drop this not worth optimization").

- **Compact Create player on short windows** (~650 px tall): the 300 px player minimum (alpha.12 row 43) leaves the composer scrolling 71-141 px there after alpha.14 row 9. Owner, 2026-12-09: "ignore this".

- **Image → SVG and Vector follow-ups** (owner, 2026-12-09: "svg in backlog"; found in the user test): drop a full-size
  white background rectangle when cleaning an SVG (the cat sat in a white box on Vector's paper); the take's read-only
  SVG code view with Copy and an SVG download (Download gives the PNG today); Vector's "Writing 0.0 s" step time.

- **Mic, stretch and sidechain moved to alpha.18 row 9 (owner, 2026-12-16: "Mic, stretch, sidechain"); MIDI and virtual instruments and third-party effect plugins stay here.** **Mixer, beyond plans 64-68** (owner, 2026-12-09: "add to backlog"): record from a mic (a take from the browser's
  input), MIDI and virtual instruments, time-stretch and pitch-shift a clip on its own, sidechain (the kick ducks the
  bass), third-party effect plugins.

- **Flat option for every theme** (moved to alpha.18 and back, owner 2026-12-15: "move 11 back to backlog") (owner, 2026-12-08: "can we do this way have a flat option that modifies all existing
  ones?", then "add in backlog"): Settings › Appearance gets Flat | Depth; Flat turns off gradients, shine, glows and
  shadows on any of the 7 themes (surfaces and 1 px lines only), no new themes. Board: docs/mock/ThemeOptions.dc.html
  frame G (frames A-F, six flat dark and white themes, were the options before this). About a day: the hard-coded
  bevels and glows (key buttons, rail tiles, Assistant buttons, kind orbs, panel shadows) become tokens once.
- **Code shots: render 2D in the VM when no Mac runner is up** (owner, 2026-12-06, plan 59 point 15: "only work
  when rendered is available"; was plan 59's phase 7). code_service would draw 2D styles with SwiftShader: no Mac
  needed, but slow and outside the memory gate's placement. Until then Code shows unavailable with the reason when
  no `code` runner env is up. About 6 h.

- **Group the Gallery with Qwen Omni** (owner, 2026-11-30: "can we use qwen omni to group the gallery, on button
  after stack will trigger disabled from admin. the model will assign a description for the assets which will match
  the similar items in group", then "add it to backlog"). A Group button after the Stack toggle, greyed "Off in admin"
  until an admin turns it on; pressed, it runs in the background over the place in view, only on takes without a
  description. The omni pack's existing step (Qwen3-Omni-30B, about 20 GB while running; Qwen2.5-Omni-3B the light
  fallback; both on disk, no download) writes a short description per take: a picture from its thumbnail, a video from
  its poster and a few frames, audio from its first ~10 s. Shown that place's names (Magic assets, earlier groups) and
  told to reuse one that fits, so same subject and setting land in one group and anything new starts its own; the
  description is kept on the take (also good for search and short names). Replaces the stopped DINO "group by look"
  build (owner: "stop the development of model"); covers pictures, video and audio in one model. Open, ask one by one:
  what "similar" means (same subject, or same shot), groups beside stacks or replacing them, the place in view or the
  whole Gallery, and Omni 30B or 3B.

- **Back from alpha.18 row 11 (owner, 2026-12-16: "move this to backlog"); plan 84 and boards (TextToVideo 8-11, BlockDialog 9) drawn, not approved, on branch feat/live-preview-clip (34429996): LTX clips cheap, H3 Mac 3 per run, no sound mid-run, about 29 h.** **Live preview clip while a video runs** (owner, 2026-11-20: backlog): 8 frames from the middle, refreshed each
  step, with sound and a scrubber, as the TextToVideo board draws. Needs the runner to send preview clips (contract and
  runner change) and costs a little GPU time per step.

- **Generate ETA from size and length** (M7). The estimate under Generate is the last run's time, so after a long
  run it overstates a small one and the other way round. Scale it by megapixels × frames × steps.
- **MiniMax H3 image-input runs are not bit-repeatable** (M7 pack 3). With the same seed, first/last frame and
  reference runs differ by 37–41 dB (a silent video reference by about 30 dB); text to video repeats exactly. The
  cause is inside h3.c, not found; the goldens use PSNR bars.
- **Create header wraps with a long session title** (M7 pack 3). The memory chip drops to a second line; the board
  shows one row. Let the title and the top label truncate (web_service/components/create/create.tsx).
- **Exact Timeline frames for agents** (owner, 2026-11-23: backlog; plan 24 open point 8). `POST …/timelines/{id}/frame`
  and the MCP `timeline_frame` answer a video clip's nearest stored frame (its poster or last frame), not the frame at
  that time. Exact: the media job `frame` with `at` widened to `first | last | index`, the runner's media worker
  (ffmpeg, no GPU), idempotent per (take, index), its image a frame take; about 5 h (plan 24 §28.5).
- **Done (checked 2026-12-15): Settings › Providers has Save key, Replace key and Remove key (alpha.12 row 29).** **Enter a remote provider's API key in Admin › Model providers** (owner, 2026-11-21: "add to the todo"). Today the
  form takes only a key file name, and the admin puts the key in `deploy/secrets/providers/` and restarts pipelines.
  Proposed: a write-only API key field (after saving it shows only "key set" and the last 4 characters, never the
  key, not even to an admin; a Replace key button), the key stored encrypted in the pipelines database under a master
  key file in `deploy/secrets/`, never logged; the key-file option stays. Needs the owner's yes on relaxing the
  secrets-are-files rule (keys would then also be in database backups), a write-only field in the contract, the
  board updated first, and tests that the key never comes back through the API or logs. About half a day to a day.
- **Evaluate cloud vendors such as fal and Magnific** (owner, 2026-11-21: "add to todo only for evaluation not
  build"). Not to build yet: weigh whether and how. The shape considered: a "cloud" runner env (no GPU, a container in
  the stack) whose packs call the vendor's API instead of loading weights, so a vendor model is one more model in
  Create, pipelines, batches, the Timeline and the assistant, and its result a normal take. Per vendor a small adapter
  (submit, poll, fetch) mapping its models onto the canonical params, so a vendor can be swapped without UI changes.
  To evaluate: money per run (cost recorded on the take, daily spend caps, the price on confirm cards, an idempotency
  key so a retry never pays twice); egress (references and LoRAs uploaded to the vendor, shown before a run, under
  `REMOTE_MODELS` and a per-vendor switch; keys as files in `deploy/secrets/vendors/`); results downloaded at once
  (vendor links expire); seeds that may not repeat, queue waits, content-policy refusals, each vendor's terms.
  Magnific fits as an Upscale take action and a pipeline step; fal as a short curated list of models. Rough size if
  built: 2–4 days for the runner and the first vendor, about a day per further vendor or model family.

## Skills (decided 2026-11-25; now alpha.2 item 36)

A plugin kind `skill`: text that teaches the Assistant a craft (an animator, a cinematographer, a voice director)
and how to do it in helmstudio. `plugins/<name>/plugin.json` (kind skill, `"format": 1`, title, when to use) plus
`SKILL.md`, optional extra files read on demand and recipes as data (checked against the install's settings). The
prompt holds one line per skill that is on; the full guide is read into the chat when an ask fits or the user types
@<skill> (a "Using skill" line). Text only: actions come from Assistant tools plugins with their cards.
Added without an app update (owner: "i would want to add a skill into the plugin without upgrading the app"): drop a
folder or a .zip into `~/.helm/plugins/` (owner: "use ~/.helm as the outside dir"); the app picks it up on start,
Rescan or by watching the folder, off until turned on. Built-in plugins (shipped with the app) and the user's both
show on the Plugins page; the user's copy of the same name wins ("replaces built-in"). An older app refuses a newer
`format` with "needs a newer helmstudio". Later: upload a zip on the Plugins page for servers without folder access,
skills in pipeline agent nodes.

**Magic director skill** (owner, 2026-11-27: "do we need magic focused skill for aour assitant in addition to animator",
then "the skill should make assistant plan first the charector, porps, settings, etc in order"). Draft after the owner's
real-world test of Magic, so it fixes how the Assistant actually plans boards. The craft of a whole board (the built-in
knowledge keeps the tool mechanics; Cinematic filmmaker keeps framing and moves, referenced, not repeated). Planning
order, enforced: 1 characters (look, outfit, age, voice; their views made first), 2 props that recur or matter, 3
settings (places, wide and reverse angles), 4 the look (one style line every frame reuses), 5 beats (moments with
lengths that add up to the target), then 6 storyboard frames (one per beat, @ the characters, props and setting,
framing, move), 7 shots from the liked frames, 8 voice, music and sound tied to shots. Steps 1-5 are shown as a plan
for the owner's OK before any GPU time. Also: cheap sketches first and finals only for picked frames (variant per
stage), the GPU limit, model fit (LTX vs MiniMax H3, first/last frames, joins), sound with picture (ties, music
sections on beats, MMAudio from a shot), reviewing like a director (compare, pin, say why, flag out of date before
Send), and sample plans (30 s ad, 1 min story, music video) with lanes, block counts and a GPU budget.
Line it up with the Animator skill (owner, 2026-11-27: "will it complement anitor skill or contradict it"): the
order everywhere is idea and the style line first (as the Animator says: a later style change redoes every keyframe),
then characters, props, settings, then beats, frames, shots, sound; in Magic these are board assets (Character, Prop,
Place; Elements import as a copy), not Create Elements; the board is the shot list and Send to Timeline assembles it.
Roles: Animator = cartoon craft, Cinematic filmmaker = camera and framing, Magic director = planning and running a
board; each refers to the others instead of repeating them. Add one line to the Animator's SKILL.md: on a Magic board,
follow the Magic director skill for where things live.
**Built (2026-11-27, alpha.6 row 38; API 1.96)**: plugins/magic-director, always on for Magic and read by the
Assistant itself on the Magic screen or after a Magic tool, once per chat (owner: "add this skill internally while
using magic"); contracts/README.md "Skills". Variant per stage is written as the request's `model.variant` (API 1.94).

## Multi-arch images (noted 2026-11-25)

**Done (checked 2026-12-15): the release workflow builds every image for amd64 and arm64 (dc20b878).**

The published images (ghcr.io/janishar/helmstudio-*) are linux/arm64 only (.tools/push-images): right for the Mac app's
VM and Apple Silicon. x86 (amd64) Linux servers, most NVIDIA machines, build from source with `make up` today. Before a
Linux-focused release: build both platforms into one multi-arch image per service (buildx `--platform
linux/arm64,linux/amd64`), including the media-tools image, and test a clean amd64 install.

## alpha.3: the subscription bridge in the Mac app (owner, 2026-11-25)

**Done (checked 2026-12-15): plugins/claude-code-bridge, shipped since alpha.3.**

Owner: ship the Claude Code bridge in the public app ("its not signed app plus enthusiatic project with local use
only"; "we are using their built in claude code"), in 0.1.0-alpha.3. Stay inside Anthropic's "Can customers offer
Claude Code in their products?" conditions (code.claude.com/docs/en/legal-and-compliance): the unmodified binary, each
user installs and signs in to Claude Code themselves through Anthropic's own flow, helmstudio never collects, stores or
intermediates credentials and never pays for or resells usage. Build: rename the plugin (no "Claude Code" or
"Anthropic" in its name, e.g. "Your Claude subscription"; plain text may say it runs Claude Code), off by default and
only-you, keep the disclaimer, `run` on host mac (starts itself; Couldn't start · "install Claude Code and sign in"
when missing), bundle it in the .dmg, check the app VM reaches it, docs page. The owner confirmed
Anthropic's Commercial Terms are accepted (2026-11-25; the page says products running Claude Code fall under them).


## Code health, left from the 2026-11-28 review (owner, 2026-11-28: "Backlog only")

From docs/review/code-optimisation-2026-11-28.md; the rest of that review is merged (alpha.6 row 85).

- Magic as its own studio package: move api/studio's Magic files (about 3,500 lines, tangled both ways with runs,
  takes, the Timeline, the Assistant's tools and the projector) into their own package behind a small interface.
  Needs its own plan first; not a pure move. Parked for later (owner: "we can park the studio package task").
- The rest of the contract_tests helpers (about 850 lines that need renames).
- The Python copy of the Timeline edit rules in contracts/check*.py: drop it once the 16 contract tests that use it
  check against the fixtures' `expect` instead.

## Mac app: the window closes after an update relaunch (owner, 2026-11-29: "put in backlog")

Owner: "the update mac os has weird behavior it launches the main program then closes it"; asked what closes:
"Window opens, then quits". Seen on the alpha.5 → alpha.6 update (2026-11-28 23:29 IST). update.log says the app
was installed; app.log shows the relaunched app ran every update step (VM, images, services, runners, old images
removed) and then logs nothing more; the runners stayed up; no crash report. Suspects to check: install-update.sh's
`exec open -n` starting a second instance that hits `requestSingleInstanceLock` and exits, macOS state restoration
reopening the app too, and main.js opening the studio window only when the setup window was visible at the end of the
run. Reproduce with the update check's fake-release test mode; fix with a desktop test that fails before it.

## From alpha.9 rows 1-8 (owner, 2026-11-29: "i mean add them to backlog")

Rows 1-5 need hardware this Mac has not got (a paid GPU session, which needs the owner's yes, and a real Windows PC); rows 6-8 wait for a later release.

- Upscale on NVIDIA (plan 48 phase 4, about 3 h; owner, 2026-11-30: "navidia later put in backlog"): the seedvr2 extra on the runner's CUDA torch, the same parity golden, in the same GPU session as the other checks
- Revoice on NVIDIA (alpha.9 row 26; owner, 2026-11-30: "Later", with the other NVIDIA checks in one GPU session): the Lost Lamb golden on CUDA, and the revoice extra in Dockerfile.cuda if it passes
- NVIDIA check and choices for alpha.6 rows 1-3 (built in alpha.6 as code and tests): one GPU session for the Turbo LoRA on H3 Base fp8, the prebuilt ZONOS3 server and the automatic SGLang setup; the prebuilt server's card list (proposed 75, 80, 86, 89, 90, 120a), whether cudart and cuBLAS ship inside it, and when its CI build runs (owner, 2026-11-27: "next release") (from alpha.7 row 1; owner, 2026-11-29: only 2 changes in alpha.7) (from alpha.8 row 1)
- The Turbo LoRA on MiniMax H3 Base fp8 again (from alpha.6 row 1; owner, 2026-11-27: "move 1–3 to next release"): after row 1's GPU check passes, drop `variants: [base]` on turbo and turbo_ref (model.yaml, the registry fixture, the help texts, test_minimax_turbo, run-on.test) as b3e4b840 did (from alpha.7 row 2; owner, 2026-11-29: only 2 changes in alpha.7) (from alpha.8 row 2)
- The prebuilt ZONOS3 server's release job (from alpha.6 row 2): after row 1's GPU check, turn the zonos3-cuda job on in release-images.yml (drop `if: false`, put it back in release-files' needs and its download step) (from alpha.7 row 3; owner, 2026-11-29: only 2 changes in alpha.7) (from alpha.8 row 3)
- The SGLang preflight's hostname limit (from alpha.6 row 3; 63 characters is a guess): set it on row 1's GPU check (from alpha.7 row 4; owner, 2026-11-29: only 2 changes in alpha.7) (from alpha.8 row 4)
- A Windows (WSL2) test on a real PC (from alpha.6 row 4, alpha.5 item 8; owner, 2026-11-27: "4 as well") (from alpha.7 row 5; owner, 2026-11-29: only 2 changes in alpha.7) (from alpha.8 row 5)
- CI on main: a GitHub workflow that runs on a push to main (a merge), not on every branch push or pull request (owner, 2026-11-29: "1 only on merge to main"): each changed service's `make test lint` (auth, studio, files, pipelines, runner, web, cli, desktop) and `make contracts-check`; the full contract suite and the browser journeys on the same push if the runners allow, else on demand; a red run is fixed before the next release tag (from an outside review: "no push/PR CI running the test suite") (from alpha.8 row 7)
- "Your first film in 10 minutes" on the docs site: install the Mac app, sign in, a Magic board made with the Assistant, Export; short, with pictures, for someone new (the docs session writes it; owner, 2026-11-29) (from alpha.8 row 8)
- Public GitHub issues for known work: 8 to 10 from the backlog and this list (the Windows test, the window that closes after an update relaunch, the NVIDIA check, an Upscale step, …), some marked "good first issue"; the list is shown to the owner before anything is posted (owner, 2026-11-29) (from alpha.8 row 9)

## Less text in every design (owner, 2026-11-30: "make a backlog item to review all the design and reduce verbosity making the user less overwellmed")

- Review every board in docs/mock/ and the screens built from them (web_service), and cut the UI text to the rule in the
  design system's "Content fundamentals" (as few words as possible): drop helper sentences, reasons and context the
  header already gives; keep only the numbers, labels, buttons and short error reasons a user needs to decide or act.
  Boards first, then the app to match; the design system's component previews too. The Upscale board (7ab551a4) is the
  example.
- **Faster test loop** (owner, 2026-12-01: "not now", after asking whether every feature will take this long to
  test): dev with live reload (web on `next dev`, studio restarting on save) instead of an image rebuild per fix, and
  the contract suite in parallel (pytest-xdist; ~20 min to ~5-7). Tooling only (compose files, Makefile), about 2 h.

- **SVG uploads** (plan 65 point 9): the user's own .svg into Gallery, sanitised like generated SVGs (+4 h). Owner,
  2026-12-08: "Backlog".

## Batch runs for models that swap parts (owner, 2026-12-11: "drop it to backlog")

- Planned in [plan 74](plan/74-batch-runs.md) (alpha.15 row 12): a released run also carries up to 8 of the user's
  queued runs on the same model; the runner encodes their prompts first into its node cache, so the text encoder loads
  once and the transformer stays loaded. About 24 h. Gain mostly MiniMax H3 Image (~42 s a picture, ~30 %); LTX small;
  H3 video nothing after int8 (plan 71). Pick up with plan 74's defaults.

## Sync the claude.ai artifacts · **moved to alpha.18 row 12** (2026-12-15) · **done 2026-12-16** (owner, 2026-12-11: "add a backlog to upadte the artifact")

- The repo copies are the source now (CLAUDE.md "Design system"); the claude.ai Design System
  (https://claude.ai/artifact/ACz7ZcQyjdZ6NVFZc95Rk9) and the boards canvas
  (https://claude.ai/artifact/M6HPauDMh4q6R2dMbCe8zR) are behind since 2026-12-11: at least
  docs/design-system/components/LyricsBox/README.md, components/TempoKey/README.md and docs/mock/CreateMusicSound.dc.html
  (plan 75 frames 8, 8a, 8b, 8g; 2c redrawn). The artifacts connector in that session could not see them ("not found";
  another account): reconnect it to the owner's account, then publish every docs/design-system and docs/mock file
  changed since then.
- 2026-12-12: the Design System is synced (version 1797068994-87db: every docs/design-system file changed since alpha.14,
  CaptionEditor added; owner: "also update the artifact design"). The boards canvas is still behind: it predates the
  Mixer, Ideogram and Waveform boards (last published 2026-12-01).

## LTX-2.5 int8 on Hugging Face (owner, 2026-12-11: "move ltx huggingface upload to backlog")

**Done 2026-12-13:** uploaded to Janishar/LTX-2.5-int8 @ c5af43fa (gated auto); the pack downloads it (alpha.16, plan 72 §8).

- Upload our three LTX-2.5 int8 files (plan 72; distilled and dev transformers 24.6 GB each, Gemma text encoder 16 GB,
  on the T9 in ltx-2.5/) to a gated repo (users accept the LTX-2 Community License first), with LICENSE, NOTICE and a
  model card as for Janishar/MiniMax-H3-int8, then add it as the int8 download source in packs/ltx/model.yaml. First read
  the full licence (it is in Lightricks/LTX-2.5's model card, no LICENSE file). Alternative noted: ask dgrauet for public
  access to dgrauet/ltx-2.5-mlx-q8 (same author as our MLX code; its layout needs a loader path).

## Waveform look: Wave (Audacity-style) and Bars · **moved to alpha.18 row 10** (2026-12-15) (owner, 2026-12-11: "okay move this to backlog")

- Planned in [plan 76](plan/76-waveform-look.md) with board docs/mock/WaveformLook.dc.html (W1-W5; was alpha.15 row 4):
  a per-device setting, Wave the default (owner: "current and audacity version only, audacity default"): signed min to
  max per pixel column with an RMS core in a lighter tone; Bars is today's look. Browser only, about 16.5 h. The owner
  did not like a Frequency/RGB look (dropped). The board is drawn but not yet approved.
- Add with it (owner asked, 2026-12-11): zoom in Create's player and the full-screen media viewer (pinch, cmd-scroll,
  - / +) and follow (while zoomed and playing, the waveform scrolls under a fixed centre playhead); about 6-8 h more,
  board frames first.

## Back up media and the database to another drive (owner, 2026-12-12: "in backlog add option to take backup on media and database to another drive")

- An option (Settings, and the Mac app's menu) to back up the takes' media and the database to a folder the user picks,
  for example an external drive: a full copy first, then only what changed; a restore from it. On the Mac app both live
  on the VM's data disk (12 GB today, up to 60 GB). Not planned yet.

## Universal player (owner, 2026-12-13: "do 2 and put 4 in backlog")

- From alpha.16 row 4: Universal player: a take (audio or video) keeps playing when you leave its screen (Create, Gallery, Mixer, Magic, Timeline): a small player bar (title, play/pause, seek, close; a video as a mini picture) stays across screens until stopped or another plays (alpha.15 row 9; owner, 2026-12-10: "add a universal play if i play and move away that should play in background both video and audio")

## Delete, export and import a project (owner, 2026-12-13: "add this feature in backlog")

- Owner's words: "option is to delete sessions create, timeline, magic, mixer basically any creation part which will also
  remove all the assets from the disk, export option that download a project with structure with assets of that session.
  import that recreated that as it was. deletion with a confirmation dialog, import option in a session reject if not
  maching create in timeline lets say and message where to import this".
- **Delete:** any creation (a Create session, a Timeline sequence, a Magic board, a Mixer mix) deleted together with every
  take and file it alone uses, so the disk space comes back; a confirmation dialog (what goes, the size, not undoable);
  takes another creation still uses are kept.
- **Export:** one download (an archive) of a creation: its structure (the doc, revisions as needed) and every take and
  file it uses, in a folder layout.
- **Import:** the archive recreates the creation exactly as it was (takes, refs, settings). Import sits in each kind's
  own screen; an archive of another kind is refused with where it goes (e.g. a Create session imported in Timeline:
  "A Create session · import it in Create").
- Not planned yet: needs a board first (the delete confirm, the export and import entries, the refusal), and links to
  Storage (plan 78) and the backup item above.

- **Moved to alpha.18 row 8 (2026-12-15).** **Fill loading on every route** (owner, 2026-12-13: "what about showing loadin in next redu?", then "okay leave we wil see it later"): a slow-mo fill started outside the board's own edit (a forced new version, the fill route) showed no "Waiting" on the board's shot; every fill run tied to a clip or block should show its loading state on the board and the timeline.

- **Moved to alpha.18 row 7 (2026-12-15).** **Slow-mo "Delete unused" misses replaced versions** (found 2026-12-13 on the owner's "delete the unused ghosted fills after the redo"): studio counts every fill version with the same model, span and frame count as "used", so an older version replaced by a newer one is never removed by Delete unused (it deleted 0 of 21); only the version a clip plays (the newest ready one) should count.

- **Moved to alpha.18 row 6 (2026-12-15).** **Add a machine from Settings › Hosts** (owner, 2026-12-13: "curious how man i manually add host?", then "yes add it to backlog"): today a remote GPU host needs the developer steps in deploy/gpu-host/README.md (make gpu-host-secrets, runner setup, an SSH tunnel), and its name comes from old credentials (the JarvisLabs VM showed as "gcp"). An "Add a machine" button: name it, the app makes its NATS user and storage login, then shows one command to paste on the GPU machine (driver check, runner as a host process, models, the tunnel or a direct TLS link); remove and rename a host there too.

- **Done 2026-12-13 (alpha.17 row 4).** **Studio unloads the warm SGLang model before each run** (found 2026-12-13 on the JarvisLabs H3 fp8 batch; owner: "one put in backlog"): studio's pre-run memory check counts the already-loaded component the run is about to use (minimax-h3 base-fp8 transformer_ref2va) as extra, asks the runner to unload it, and the run reloads it (~44 s plus start-up, about 1 min of each ~17 min shot). Count a resident component the run needs as in place, not on top.

## Keep loaded for back-to-back runs (owner, 2026-12-19: "add keep loaded to the backlog")

- Ideogram runs in sequence (`alone` + `unload_after` in its model.yaml): each run frees the transformer, loads the
  text encoder from disk, unloads it, then loads the transformer from disk again. Peak 15-19 GB int8, ~10 s more a run
  (82 s vs 72 s resident, plan 77 W0).
- A "Keep loaded" option per model: text encoder and transformer stay resident between runs (~29 GB int8), dropped on
  memory pressure or when another model needs the room. Same idea fits H3 Image and Qwen Image. Overlaps
  [batch runs](#batch-runs-for-models-that-swap-parts-owner-2026-12-11-drop-it-to-backlog) (plan 74). Needs a board
  first (where the switch sits).
