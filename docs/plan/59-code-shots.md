# 59 · Code shots: video drawn by code

[← Plan index](../README.md)

Owner, 2026-12-06: "how can i enable creation of video using the approach of lemo-opuscar", then "plan the feature".

**Status:** design only. Not in a milestone, no release row yet; target after alpha.11. Nothing is built. Build only
when the owner says. Board first (below), for the owner's OK.

## The feature

A **code shot** is a video take drawn by code instead of a video model. The AI writes a small web page with one
function, `render(t)`, that draws the picture at second `t`. A headless browser (Chromium with no window) calls it once
per frame and saves each frame; ffmpeg joins the frames into an MP4. The look comes from a **style**: a written guide,
a starter page and its options (five of our own to start). Titles, credits, ink-wash legends, silent-film cards, pop-up
books and toy-town shots: sharp text, exact timing, any length up to the cap, and the same result every time.

Flow in one line: Create → the AI writes the page in a locked-down **code workspace** in the VM → still previews →
fixes → a static **render bundle** (the page and its files) in object storage → the Mac's **render runner** draws it
frame by frame → a take.

## Boards

[CodeShots](../mock/CodeShots.dc.html) (styled: the boards server on 8455; drawn 2026-12-06, waiting for the owner's
OK). Each frame is one 1440 × 900 screen, no scrolling:

1. **Create · Code**: style tiles (thumb, name, 2D/3D badge, "+ Styles"), the style's options as setting chips,
   Text (Title, Credits rows), inputs (Logo, Music) as tiles, size, fps and length chips, Stills first, Advanced
   (Writer, Seed), the cost on the Generate key ("≈ 3 min · 90k tokens"). The "+ Styles" tile shows for admins only
   (noted on the board).
2. **Working**: phase chips Writing · Preview · Fixing 2/3 · Rendering, tokens and time left, Stop; the stills strip
   (the latest round ringed, one still still drawing).
3. **Stills first**: "Preview · waiting", six stills, the change line, Fix (its token guess) and Render.
4. **Done**: the take with the Code mark, Made with (style and version, writer, tokens, render time, size), Edit… and
   Code buttons; its right-click menu with Edit code shot…, Re-render… and Download code.
5. **Edit**: the dialog over Create: Change (optional), the style's options, its Text rows (Title, Credits), size,
   fps (24, 25, 30), length, the cost on the key.
6. **Hub › Plugins**: style pack rows (name, version, author, licence, styles count, On / Off, a broken one "Over
   25 MB") and the pack's side panel (its styles with 2D/3D).
7. **Failures**: the run's errors as ErrorNotes, the blocked key's reasons, "Writer can't see".

The take menu and the pack row are drawn on this board, not as new frames on ContextMenus and Plugins (a link row
goes on those boards when built). Design system: **CodeShot** (StyleTile, StillsStrip, Code mark), in
docs/design-system/components/CodeShot/ and its README; the artifact is republished when the board is OK'd.

## Sources

- lemo-opuscar, github.com/lemomo-ai/lemo-opuscar: TECHNIQUE.md and core/README.md, read 2026-12-06 (reference data
  only; nothing copied). Its code is MIT; its style docs are CC BY-NC 4.0 (GitHub reports the repo's licence as
  NOASSERTION: mixed licences per folder).
- Our five styles: [docs/research/code-shot-styles.md](../research/code-shot-styles.md) (in progress; this plan
  references it and does not repeat it).
- Repo: contracts/README.md (Plugins, Skills, Phases, Rules), contracts/registry.schema.json (paramSchema, `sets`,
  `rules`, inspector `choices`, workflow, nodeSchema `phases`), contracts/plugins/manifest.schema.json,
  contracts/tools/catalog.json, cli/mcp.go, runner_service/packs/README.md, docs/plan/48-upscale.md (a runner pack in
  the native env), deploy/compose/media-tools.yml (a locked-down container), deploy/nats/nats.conf (a NATS user per
  service).

## Corrections from the scout (2026-12-06, read-only)

1. **The agent loop runs in pipelines_service, not in the new service.** The Egress rule (contracts/README.md, Rules)
   says only pipelines_service ever calls a model provider. So pipelines drives the AI; the new code workspace service
   only does what the AI asks (write a file, check, stills, pack) and never talks to a model or the internet.
2. **Progress steps already exist.** A node may declare ordered `phases` (API 1.36; H3 uses them) and the run strip
   draws one chip per phase (web_service/lib/runs.ts, run-strip tests). Writing · Preview · Fixing · Rendering become
   the render node's phases. No new component. A phase never goes back within an attempt, so a second preview after a
   fix stays in Fixing with its round count (Fixing 2/3).
3. **There is already an estimate route.** `POST /v1/studio/runs/plan` (API 1.25) answers the host, peak and fit. The
   cost line extends `RunPlan` with a `code` block (minutes and tokens) instead of a new route.
4. **Choice tiles come from the runner's registry; styles come from plugins.** Inspector `choices` are at most 4
   tiles of 2–8 static options, published by a pack. Style packs are plugins read by studio, so the style picker is a
   Code-specific tile row fed by `GET /v1/studio/code/styles`. The rest of the form (size, fps, length, Advanced) is
   the normal derived form of the `code-shot` workflow.
5. **A param value cannot be a free object today.** `paramValue` (messages/defs.schema.json) is a fixed list of shapes
   (scalars, media, span, voice, rows). A style's options need a new value shape: a flat map of name → scalar.
6. **Skill zips are capped at 5 MB.** A style pack carries fonts and thumbs, so this kind gets its own limits.
7. **The native env takes one job at a time per host.** A code render on the native runner waits behind an H3 run
   on the same Mac (open point 6).
8. **The render step can add the music itself.** The runner already has ffmpeg; muxing a music take inside the render
   stage gives one take with sound, without the separate mux job (`POST …/takes/{id}/mux`).
9. **NATS has a user per service with fixed subjects**, so the new service gets its own user that can only answer
   `code.ws.*`, and only pipelines may ask it.

## Facts

- **The page contract** (theirs, which we keep in spirit and write in our own words): `window.DUR` (seconds),
  `window.render(t)` (pure: same `t`, same picture), `window.READY` (set once fonts and images are loaded), optional
  `window.EV` (timed cue events for sound) and `window.TEXTS(t)` (every text on screen with its box, for a reading-time
  check).
- **Their capture**: viewport 1920×1080 at scale 1 (or a given size); waits up to 180 s for READY; JPEG screenshots
  (fast); one browser per worker, up to 6 workers; grain added in ffmpeg, never drawn in the page (grain in the page
  makes every frame incompressible).
- **GPU in the browser**: ANGLE (Chromium's graphics layer) set to `metal` on macOS. A virtual GPU (most VMs) loses the
  WebGL context, so a VM must ask for `swiftshader` (software drawing): it works, slowly. 3D: three.js on WebGL2,
  rendered at 2× and scaled down for depth of field.
- **Our rules for every style** (docs/research/code-shot-styles.md): `render(t)` pure, seeded random numbers, no clock,
  no state between frames; assets loaded in `setup()`; the user's text drawn as text; credits only name what the user
  typed.
- **Our first five**: Cutline (2D titles and credits), Brushtale (2D ink wash), Hand Crank (2D silent film), Foldstage
  (3D pop-up book), Tabletop (3D toy town).
- **The precedent**: plan 48's `seedvr2` pack: a native-env pack that fetches a pinned program on first use into the
  runner's cache, reports stage progress, is stopped by killing its child, and is placed by the memory gate.

## What comes in

- **Create: Code** as a choice in the model picker, with styles, options, chips, Stills first, phase chips, cost line.
- **The code workspace service** (new, in the VM) and **the render pack** (on the Mac's native runner).
- **3D from the start**: three.js shipped with the workspace and inside every 3D bundle; 3D renders only on a runner
  with a GPU.
- **Edit** on a code take: re-render from its own code (new options, size, fps: no AI, no tokens), or with a one-line
  change (the AI edits the code, then renders).
- **Style packs as plugins**: kind `code-styles`, the five as the built-in pack, more from `~/.helm/plugins`.
- **The Assistant and helm mcp**: `code_styles`, `make_code_shot`, `code_shot_go`, `edit_code_shot`.
- **Sound from our own models** (phase 6): music (ACE-Step) and sound effects (Stable Audio) fitted to the page's cues.

## What does not come in

- **Magic's code-shot block**: plan 60, after this ships (owner: "create first then magic"). It reuses the run, the
  workspace and the tools.
- **NVIDIA rendering**: later (backlog), as Upscale's phase 4. The renderer reads its ANGLE backend from the host
  (`metal` on a Mac; `vulkan` on NVIDIA when added), so it is a flag and a test pass, not a redesign. Until then
  NVIDIA hosts never get a code render.
- **The VM rendering 2D as a fallback**: a later phase (7), after the Mac path is proven. Until then a code shot needs
  the Mac's native runner up.
- **A plugin wrapping lemo-opuscar**: dropped by the owner.
- **Their style docs**: never copied or reworded (CC BY-NC). **Their code**: not copied either; if a later change
  copies any of it (MIT), NOTICE credits them.
- **npm or pip installs by the AI**, video takes as page inputs (images and audio only in v1), 4K, more than 60 fps,
  voice lines spoken by TTS inside a code shot (a later plan; Magic will lay voice over it).

## Design

### How a code shot runs

1. **Create** posts a normal run (`POST /v1/studio/runs`) of the workflow `code-shot`. A client-sent `bundle` param
   is refused (422 "bundle: set by studio"); only the hold/release path below sets it. Studio sees family `code`,
   checks the style and its options, and **holds** the run: status `queued`, `Run.code.step` = `write`. "Held" is the
   dispatcher's existing state for a paused batch's runs (`snap.held` in `look`, dispatcher.go: no host, no
   position, never released): its query also takes a code run whose step is not `render`. A held run counts against
   `MaxOpenRuns` (it is `queued`).
2. Studio **copies the input takes** into `u/<owner_id>/code/<run_id>/in/` (with its own key), then its outbox sends
   **`cmd.code.write`** to pipelines (keys only, never bytes): run id, owner, style (pack, name, version), prompt,
   options, texts, the copied inputs' keys, size, fps, length, stills first, writer model; for an edit, the earlier
   bundle's key and the change line.
3. **pipelines** runs the agent: the system prompt is our page contract and rules plus the style's guide; the tools
   are the workspace's (`write_file`, `read_file`, `list_files`, `check`, `stills`, `finish`). Caps: 40 tool calls,
   3 fix rounds after the first preview, a token budget per shot (open point 9). Each step publishes
   **`evt.code.step`** (phase, round, stills keys, tokens so far). Studio's projector (durable `studio-code`) turns
   each into the run's `progress` event with `phase_id` (write, preview, fix, render) and `step`/`of` (the round), so
   the run strip (web_service/lib/runs.ts `track`) draws the phase chips with no new component, and updates
   `Run.code`.
4. The **code workspace** (code_service) answers each tool over core NATS request/reply (`code.ws.<op>`): plain RPC,
   not JetStream, nothing stored; a lost answer is a tool error the agent sees. NATS `max_payload` is 1 MB
   (deploy/nats/nats.conf), so a written or read file is capped at 256 KB and stills travel as keys, never bytes. It
   works inside its sandbox. `stills` draws chosen times with SwiftShader and stores JPEGs under the run's key prefix; a model that
   sees gets them as pictures; every model gets the page's errors, `DUR`, the text-reading check.
5. **Stills first on**: the run waits in phase Preview with the stills; the user picks Render, or Fix with one line
   (`POST /v1/studio/runs/{run_id}/code` {action: render | fix, note}). After a Fix round the run waits again with
   the new stills, every round until Render or the 3-round cap (then Render only). Phases never go back within an
   attempt, so that wait shows on the Fixing chip ("Fixing 1/3 · waiting"). Off: the agent goes on by itself.
6. `finish` → the workspace **packs the bundle** (`u/<owner_id>/code/<run_id>/bundle.zip` and `manifest.json`) and
   pipelines publishes **`evt.code.done`** {bundle key, manifest summary, tokens} or `evt.code.failed` {detail}.
7. Studio checks the bundle key is under `u/<owner_id>/code/<run_id>/`, fills the run's `code/render` node `bundle`
   param with it (the only writer of that param), sets step `render` and **releases** the run: the dispatcher places
   it as any run (queue, host memory gate, native env). The runner refuses a bundle key not under the run owner's
   `u/<owner_id>/` (failed, "Bundle not yours").
8. The **render runner** draws it (below) → `evt.run.output` → the take, with `Take.code`.

Stop at any step cancels the run (writing, fixing, or waiting at the stills): before render, studio sends `cmd.code.stop` (pipelines stops the agent; the
workspace drops the run's folder); during render, the runner kills the browser. Another user's run or take is 404.

### Contract (next API minor: 1.136, or the next free one when built)

- **The page contract and the bundle**: a new README section "Code shots" (normative) and
  `contracts/code/manifest.schema.json`:
  - `format` 1, `entry` (`index.html`), `width`, `height`, `fps`, `duration_s`, `dim` (`2d` | `3d`), `seed`.
  - `style` {pack, name, version}, `writer` {provider, model} (null for a re-render), `libs` [{name, version}]
    (three.js and our helper lib, pinned).
  - `files` [{path, bytes, sha256}]: plain relative paths, at most 300 files and 50 MB packed (open point 4).
  - `inputs` [{take_id, path, kind: image | audio}] (copied into the bundle at pack time), `options` (the style's
    values), `options_schema` (the style's options schema as it was, so a re-render checks new values with the style
    or its pack off), `texts` (the user's fields).
  - `events` [{t, type}] (optional, from `window.EV`, for sound in phase 6).
  - The page reads `width`, `height`, `DUR` (seconds), options, texts and inputs from `helm.json` in the bundle at
    load and draws in relative units (fractions of width and height, seconds as fractions of `DUR`), so a re-render
    with new options, size, fps, length or texts needs no AI. A style's starter page does this; the guide says so.
- **The registry**: the `code` family's fixtures (`contracts/fixtures/registry/code.{nodes,workflows}.valid.json`).
  Node `code/render` {bundle (string, set by studio, hidden in Create), style (string), options (new type `options`:
  a flat map of scalars checked against the style's schema), width, height, fps, frames, music (media: audio,
  optional)} → Video; `phases` write, preview, fix, render. Workflow `code-shot` ("Code", media video, `action`
  "Code"). The value shape `optionsValue` joins `paramValue`.
- **Messages** (new, each with a valid and an invalid fixture): `cmd.code.write`, `cmd.code.stop`, `evt.code.step`,
  `evt.code.done`, `evt.code.failed`; `req.code.ws` (one schema, `op` = open | write | read | list | check | stills |
  pack | drop). NATS (core request/reply, not JetStream): user `code` subscribes `code.ws.*` only, publishes
  nothing (`allow_responses: true`, so it can answer only the request in hand), no JetStream; pipelines may publish
  `code.ws.*` and `evt.code.>`; studio publishes `cmd.code.>` and consumes `evt.code.>` (durable `studio-code`).
- **Egress** (contracts/README.md, "What leaves the machine" and `PipelineEgress`): the code agent gets an entry like
  any agent node: `where`, `provider`, `model`, `fields` (`prompt`, `texts`, `options`, `tool:stills` for the still
  pictures, `tool:check`, the style guide), `per_row {calls: 40, tokens: the shot's budget}`. With a remote provider
  picked as writer, the prompt, texts and stills go to it (listed in the run's egress). With the
  deployment's remote switch off, the writer must be a local tool-calling model (a server model that passes the host
  rule); a remote pick is refused (422 "Writer is remote: remote is off").
- **HTTP** (openapi):
  - `Run.code` {step: write | preview | fix | wait | render, round, stills: [{t, url}], tokens_in, tokens_out,
    writer, note}: absent for other runs.
  - `RunPlan.code` {write_s, render_s, tokens, peak_gb, fits}.
  - `POST /v1/studio/runs/{run_id}/code` {action: render | fix, note?} → 202 (409 when not waiting).
  - `GET /v1/studio/code/styles` → the styles that are on: name, title, dim, thumb url, pack, version, options
    schema, inputs, texts.
  - `Take.code` {style, pack, version, dim, writer, tokens, run_id}; `GET /v1/studio/takes/{take_id}/code` →
    {manifest, url (the bundle zip, signed 10 min)} for Download code.
  - `POST /v1/studio/takes/{take_id}/code-edit` {change?, options?, texts?, width?, height?, fps?, length_s?, plan?}
    → 202 {run_id} (with `plan: true`, the plan). No `change`: render only, 0 tokens (new options or texts are
    written into the copy's `helm.json`, checked against the manifest's `options_schema`). Not a code take: 422 "Not a
    code shot".
  - `POST /v1/studio/runs` with a `bundle` param on a `code/render` node: 422 "bundle: set by studio".
- **Errors**, always `{"detail"}` in plain words: "Style is off: Plugins", "Options: <name> <reason>", "No render
  runner: start helmstudio on the Mac", "3D needs a GPU host", "Over 60 s", "Page error: <first line>", "Too slow:
  5 s on one frame", "Writer can't use tools: pick another model".

### The code workspace service

- **Name** `code_service` (open point 1), folder `code_service/`, image `helmstudio/code`, compose file
  `deploy/compose/code.yml`. Python 3.14 on the Debian slim image (Playwright's Chromium does not run on Alpine's musl),
  Playwright for Python with its `chromium-headless-shell`, three.js and our helper lib (MIT, with their licence
  files; versions in [14-dependencies.md](14-dependencies.md)). Its own pyproject, lockfile, Dockerfile, Makefile, `.env.example`, tests.
- **Object store**: its own scoped identity `code` (keys `s3_code_access_key_id` / `s3_code_secret_access_key` from
  `.tools/make-secrets`, as the `runner-<h>` ones, with a policy `code`): get and put only under `u/*/code/*`, no
  delete, no list, nothing else. Studio copies the input takes into the run's `in/` folder first, so it never needs
  `u/*/runs/*`.
- **It does**: open a workspace for a run (copies the style's starter, fonts and libs), write/read/list files, `check`
  (loads the page, collects errors, reads `DUR`, `READY`, `TEXTS`), `stills` (draws given times to JPEG), `pack`
  (manifest, hashes, zip, upload), `drop`. Style packs are read from the plugin folders mounted read-only (`/plugins`,
  `/helm-plugins`), the version checked against the request.
- **The sandbox**, layer by layer:
  1. **Network**: the container sits only on an internal network (`code-net`, `internal: true`) that reaches NATS and
     the object store, nothing else: no Kong, no Postgres, no studio, no internet.
  2. **The page**: Playwright serves the workspace's files on a made-up origin (`https://bundle.helm/`) by answering
     each request itself (route fulfil): there is no port to reach. Every other request is aborted; WebSockets
     refused; service workers blocked; a dead proxy (`--proxy-server=127.0.0.1:9`) and DNS mapped to nothing
     (`--host-resolver-rules`) catch anything that slips past. Fresh profile per run, deleted after.
  3. **Data prep** runs as JavaScript inside the same locked page (a `prep.js` whose result is saved as JSON), not as
     a process: no Node, no Python, no shell, no build step for the AI (v1 has none: open point 16). Audio beat times
     by WebAudio in the page.
  4. **Files**: plain relative paths only (no `..`, no absolute paths, no links), text types for writes (`.html .js
     .mjs .json .css .md .txt .svg`), 256 KB a file (under NATS's 1 MB payload), 300 files, 50 MB in all; binaries
     only from the style pack and the input takes.
  5. **The browser process**: Chromium runs as a child started with an empty environment (no S3 or NATS secrets,
     which the service reads from files it alone opens) and its own sandbox on: the container gets a seccomp profile
     that allows user namespaces (Chromium's sandbox needs them; Docker's default profile blocks them), never
     `--no-sandbox`. If OrbStack refuses that profile (phase 0 checks), the browser runs as a second unprivileged user
     that cannot read the service's secret files.
  6. **Limits**: read-only root, tmpfs work folder, non-root user, `mem_limit` 2 GB, `pids_limit` 256, 2 CPUs; per op:
     check 30 s, a still 10 s, stills 60 s; a run's workspace is dropped after 1 hour idle.
  7. **Owner**: every key it reads or writes must start with the request's `u/<owner_id>/`; anything else is refused
     and logged.

### The render runner (a pack, `code`)

- **Picked: a runner pack in the native env** (as `seedvr2` and `revoice`), so it gets the queue, the host memory gate,
  progress, Stop and host placement with no new plumbing. Folder `runner_service/packs/code/`: `model.yaml` (no
  variants: no weights), `native.py`, `workflows/1-code-shot.json`, `GOTCHAS.md`. A `code` extra (Playwright) in the
  runner's pyproject. The pinned `chromium-headless-shell` fetched on first use (or `make code-render`) into the
  runner's cache, as ComfyUI is.
- **Steps**: refuse a bundle key not under the run owner's `u/<owner_id>/`; fetch the bundle; check the manifest
  and every file's hash (a mismatch fails the run, "Bundle changed"); launch Chromium headless with
  `--use-angle=metal` (host setting; `vulkan` later on NVIDIA), Chromium's own sandbox kept on, the same request
  rules as the workspace (made-up origin, all else aborted, dead proxy, DNS to nothing, fresh profile); wait for READY
  (60 s cap); N pages in parallel (frames are pure, so any order; N is the host's, from phase 0, default 3: no chip in
  Create), each calls `render(t)` and
  takes a JPEG; frames piped to ffmpeg (H.264, yuv420p, BT.709, CRF 16; grain added in ffmpeg when the style asks);
  the music take muxed when given (cut or faded to the length). Progress `render n/frames`.
- **Egress on the Mac** (no container wall here, so three more locks): `--force-webrtc-ip-handling-policy=
  disable_non_proxied_udp` (no UDP around the dead proxy); an init script deletes `RTCPeerConnection` (and its
  `webkit` alias) before the page runs; the browser process runs under a macOS `sandbox-exec` profile that denies
  outbound network (and file writes outside its profile and frame folders), so a fetch from a Web Worker or an
  iframe that the route rules miss still fails.
- **Caps**: 5 s for one frame; the whole render at most `120 s + 10 × length` (phase 0 sets the factor); the browser's
  process tree watched, killed past its planned peak + 50 %; JS heap capped. Any cap → failed with the reason.
- **Memory plan** (`peak_gb`, placeholders until phase 0 measures): 2D `1.5 + 0.6 × mp × workers`, 3D
  `3 + 1.5 × mp × workers`. **Time** for the estimate: frames × the style's measured ms per frame.
- **3D only with a GPU**: the node's `dim` from the manifest; a 3D run is eligible only on a host whose runtime has a
  GPU device (the Mac's native runner). The fake runner's `echo-code` makes a fixed MP4 for tests.

### Style packs (plugin kind `code-styles`)

- A folder (or `.zip`) with `plugin.json` (`kind: code-styles`, `format` 1, `title`, `version`, `author`, `licence`,
  `source`) and `styles/<name>/`: `GUIDE.md` (our guide), `index.html` and its `.js` (the starter page), `thumb.webp`
  (16:9, 480 px), optional `fonts/` (`.woff2 .ttf .otf`, OFL) and `assets/` (`.png .jpg .webp .svg .json`).
- Each style in the manifest: `name`, `title`, `dim` (`2d` | `3d`), `for` (one line), `options` (ParamSchema subset:
  enum, int, float, bool, with `label`, `default`, `min`/`max`, `option_help`, `sets` and `rules`, at most 12),
  `inputs` [{name, label, accepts: image | audio, optional}], `texts` [{name, label, max, rows?}].
- **Static files only**: nothing in a pack ever runs outside the locked render page. Same discovery as skills
  (built-in `plugins/`, then `~/.helm/plugins/`; Rescan; off until an admin turns it on; `needs_newer`, `broken`
  rules; yours wins over a built-in of the same name). Limits: 25 MB a zip, 400 entries, 60 MB unpacked, plain
  relative paths, no links (a zip with a `..` path, an absolute path or a link entry is `broken`, never unpacked).
- **When**: phase 2 adds the kind, the pack manifest schema and the scan of the built-in `plugins/` only (the
  built-in pack with Cutline). Phase 5 adds `~/.helm/plugins/` (folder and `.zip`) and the Plugins page rows.
- The **built-in pack** `plugins/code-styles/` holds the five, written from docs/research/code-shot-styles.md. It is
  on from the first scan (as Magic director): Code needs at least one style. Admins can still turn single packs off.
- Studio keeps pack rows in its `plugins` table (as every kind) and answers `GET /v1/studio/code/styles` from the
  packs that are on; options are checked by studio's existing param checker (sets, rules) before a run is held.

### Create (board frames 1–4)

- **Model picker**: `Code` (from the `code-shot` workflow; video icon). Picking it shows:
  - **Style tiles** (thumb, name, 2D/3D tag), three to a row; the last, "+ Styles", only for admins (opens Hub ›
    Plugins).
  - **The style's options** as chips with popups (enum, number, slider), `sets` applied on pick, `rules` shown under.
  - **Size, fps, length** chips (1920×1080, 1080×1920, 1080×1080, 1280×720; 24, 25, 30; 2–60 s).
  - **Prompt**; the style's **text fields** (Title, Credits rows); its **inputs** (Logo, Music) from the take picker.
  - **Stills first** toggle; **Advanced**: Writer (model), Seed. No Workers chip: render workers are the host's
    (phase 0, open point 7).
  - **Cost line** on the Generate key: `≈ 3 min · 90k tokens` from `RunPlan.code`; the key is disabled with the
    reason when it does not fit (`No render runner`).
- **Hidden until phase 3**: from phase 1 studio leaves the `code` family out of the workflows it offers Create's
  model picker (one filter, removed in phase 3); the Assistant and helm mcp reach it from phase 2. (Picked over
  registering the pack only in fake mode: phase 2 needs the real pack on the Mac.)
- **While it runs**: the phase chips; in Preview with Stills first, the stills strip with Render and Fix.
- **Dialogs fit one screen**: options are chips with popups; credits rows are the only list that scrolls.

### Edit, menus and the Gallery (board frames 4–5)

- **Edit…** on a code take: the change line (optional), the style's options, its Text rows (Title, Credits), size,
  fps (24, 25, 30), length; the cost on the key. With no change it re-renders from the take's bundle (0 tokens: new
  options and texts go into `helm.json`, checked against the manifest's `options_schema`); with one, the AI edits that
  bundle, then renders. The new take
  has the old one as its parent (same stack).
- **Right-click** (tools/actions.json, plan 46): `take.code_edit` (Edit code shot…: the dialog with Change focused),
  `take.code_rerender` (Re-render…: the same dialog without Change, 0 tokens), `take.code_download` (Download code: the
  bundle zip); greyed reasons "Not a code shot", "Style is off: Plugins" (re-render still allowed: the bundle carries
  its own files). Shown in Create, Gallery and the Timeline's clip menu.
- **Gallery detail** (and Create's Made with): the Code mark; Made with: style, pack version, writer, tokens, render
  time, size; buttons **Edit…** and **Code** (download icon: the bundle zip).

### The Assistant and helm mcp

In `contracts/tools/catalog.json`, served by studio, surfaces `assistant` and `mcp`:

- `code_styles` {} → the styles that are on with their options, inputs and texts (read only).
- `make_code_shot` {style, prompt, options?, texts?, inputs?, width?, height?, fps?, length_s?, stills_first?, plan?}
  → {run_id} or the plan; card `run` (the ask rule: tokens and minutes). Then `wait_run`, `get_take` as today.
- `edit_code_shot` {take_id, change?, options?, texts?, width?, height?, fps?, length_s?, plan?} → {run_id} or the
  plan; card `run` (no `change`: 0 tokens).
- `code_shot_go` {run_id, action: render | fix, note?}: with Stills first, after looking at the stills (`wait_run`
  returns `code.stills`; `look_at` sees them), Render or Fix; no card (the run was already approved).
- A one-line card in the Assistant's prompt names the styles that are on; a short guide `code-shots` (skill, built in)
  tells it when a code shot beats a video model (titles, text, diagrams, exact timing).

### Cost and estimate

- **Tokens**: the style's running average from past shots (first: a fixed guess per style in its manifest, e.g. 80k
  in, 20k out), plus about 1.5k per still to a model that sees; shown as `≈ 3 min · 90k tokens` with the minutes. Spent tokens go to the same
  spend table as the Assistant's, tagged `code`.
- **Minutes**: writing (the average) + render (frames × ms per frame of that style at that size) + queue.
- **Limits**: the Assistant's daily caps count code shots too.

## Phases (each ships alone, smallest useful first)

| # | Phase | Hours | Ships | Gates |
|---|---|---|---|---|
| 0 | **Spike**: a 2D and a 3D test page (ours) at 1080p24, 10 s, on the Mac with metal: ms per frame, peak, workers 1–4, JPEG vs PNG, two renders hash-equal; headless shell in a slim container on OrbStack with SwiftShader: still time; the escape checks by hand; Chromium's sandbox in the container (seccomp profile) and `sandbox-exec` on the Mac; confirm the pins in 14-dependencies.md | 6 | numbers for the formulas, the pins | none (no repo code) |
| 1 | **Render path, dark**: contract (manifest, page contract, `code` family fixtures, `optionsValue`, phases), the `code` pack (fetch, check, render, mux, caps, progress, Stop, the Mac egress locks), `echo-code`, goldens and escape tests; studio leaves `code` out of Create's picker | 14 | a bundle in object storage renders to a take (tests only) | runner `make test lint`, contracts-check, contract tests for runs |
| 2 | **Workspace and agent, API**: code_service (container, sandbox, its NATS user and S3 identity, ops, stills, pack), plugin kind `code-styles` (manifest schema, scan of the built-in `plugins/` only) with Cutline, pipelines' agent loop, caps and egress entry, studio's input copy, hold (held state), projector and release, `cmd/evt.code.*`, `Run.code`, `Take.code`, `RunPlan.code`, `GET …/code/styles`, `…/runs/{id}/code`, `…/takes/{id}/code`; `code_styles`, `make_code_shot`, `code_shot_go` for the Assistant and helm mcp | 24 | code shots from the Assistant and helm mcp | code, pipelines, studio `make test lint`; contracts-check; new contract tests; full `make test` at the end |
| 3 | **Create**: board frames 1–4 approved first; Code in the picker (the phase 1 filter removed), style tiles, options with sets and rules, chips, text fields, inputs, Stills first, stills strip, phase chips, cost line; design system | 16 | Code in Create | web `make test lint`; browser check on the test stack |
| 4 | **Edit**: `…/takes/{id}/code-edit`, the Edit dialog, `take.code_edit` and `take.code_download`, Gallery detail, `edit_code_shot`; menus board frame | 8 | Edit and Download code | studio, web, pipelines; contract tests touched |
| 5 | **Style packs as plugins, the other four styles**: `code-styles` packs from `~/.helm/plugins` (folder, `.zip`), Plugins page rows; Brushtale, Hand Crank, Foldstage, Tabletop (guide, starter, thumb, options) with a golden each | 16 | five styles; packs you can add | studio, web; contracts-check; pack goldens |
| 6 | **Sound from our models**: a Sound chip (Off · Music · Music + effects): ACE-Step music from the style's sound line fitted to the length, Stable Audio effects at the page's `events`, mixed and muxed, as chained runs (as Draft, then upscale) | 10 | code shots with sound | studio, runner, web; full `make test` |
| 7 | *Later*: the VM renders 2D when no Mac runner is up (code_service, SwiftShader, slow) | 6 | backlog | — |
| 8 | *Later*: NVIDIA (`--use-angle=vulkan`, the same goldens on a paid GPU session) | 4 | backlog | — |

**About 94 h for phases 0–6.** Order: 0 → 1 → 2 → 3, then 4 and 5 in parallel (own worktrees), then 6; from the
backlog, 7 only after 5 (its SwiftShader goldens cover all three 2D styles), then 8. Magic's block is plan 60 after
phase 4.

## Tests

- **Contract**: every new schema with a valid and an invalid fixture; check.py keeps `optionsValue`, the manifest and
  the style pack manifest honest; `test_packs` checks the `code` fixtures.
- **Contract tests** (helmstudio-test, fake mode): make a code shot end to end with the fake writer and `echo-code`;
  Stills first waits, Render and Fix move on, and after a Fix it waits again; Stop in each phase, including while
  Fixing and while waiting at the stills; Edit with and without a change (texts too, 0 tokens); a style turned off
  is refused; options outside the schema 422 with the param named; a held run counts against `MaxOpenRuns` (the next
  create is 409).
- **Isolation (404)**: another user's run (`…/runs/{id}/code`), take (`…/takes/{id}/code`, `…/code-edit`) and
  bundle; a `cmd.code.write` naming another owner's key is refused by code_service; RLS on the new rows.
- **Forged bundle**: `POST /v1/studio/runs` with a `bundle` param is 422; a render command whose bundle key is under
  another owner's `u/<owner_id>/` is refused by the runner; a bundle whose file hash does not match its manifest
  fails ("Bundle changed").
- **Scoped access**: code_service's S3 identity cannot get or put outside `u/*/code/*`; NATS user `code` cannot
  publish anything but the reply to the request in hand (a publish to `evt.>`, `cmd.>` or `code.ws.x` is refused);
  Chromium's environment holds no secret; a write over 256 KB is refused.
- **Sandbox escapes** (each must fail, in the workspace and in the runner): `fetch` to `127.0.0.1`, to
  `host.docker.internal`, to Kong and Postgres by name, to a public site; `<img>`, CSS `@import`, `sendBeacon`, a
  WebSocket, WebRTC (STUN, to a literal IP too), a service worker, a fetch from a Web Worker, an iframe with
  `srcdoc` or a `data:` URL, `<link rel=prefetch>`, `window.open`, `file://`, DNS prefetch; a write with `..`, an
  absolute path, a link, a binary, an over-size file.
- **Style packs**: a zip with a `..` path, an absolute path or a link entry is `broken` and never unpacked; over the
  size or entry limits is `broken` with the reason.
- **Caps**: an endless loop in `render(t)` (5 s), READY never set (60 s), a memory bomb (killed, the reason given), a
  page error at load (the first line in the error).
- **Goldens** (determinism): each built-in style's sample bundle rendered twice → the same frame hashes on the same
  host; against the kept golden, mean absolute difference under 1.0 of 255 per frame (GPU drivers may move a bit); a
  2D golden also in the VM with SwiftShader.
- **Agent** (pipelines pytest with a scripted fake model): caps hold (40 calls, 3 rounds, token budget), a model
  without tools is refused, a model that can't see gets text checks only.
- **Web** (vitest): the Code form from a style schema, sets and rules, the stills strip, the cost line, the menus.

## Risks

- **The AI writes weak pages.** Mitigation: strong style guides, starter pages that already work, stills and a fix
  loop, Stills first. The writer model matters most (open point 8).
- **A sandbox hole.** Mitigation: five layers (network, made-up origin, no processes for the AI, file rules, limits)
  and the escape tests in the gate; Chromium kept current with each pin move.
- **GPU differences break the goldens.** Mitigation: a tolerance, hashes only on the same host.
- **Waiting behind H3** on the native runner (open point 6).
- **Chromium updates** may change ANGLE behaviour on Metal: pin the headless shell; move the pin only after the
  goldens pass (GOTCHAS.md).
- **Token cost** surprises: the cost line, the per-shot budget, the Assistant's caps.
- **Object store reach**: code_service has its own S3 identity limited to `u/*/code/*` (per owner is not possible
  with a static identity, as for the runners), so a hole in it reaches other users' code folders, not their takes;
  the service checks the owner prefix itself, and Chromium runs with no secrets in its environment, sandbox on.

## Open points (recommended default first)

1. **Service name.** (a) `code_service` (image `helmstudio/code`) · (b) `workshop_service` · (c) `codeshot_service`.
   Default (a): plain, matches the `code` family and subjects. Cost: none.
2. **Max length.** (a) 60 s · (b) 120 s · (c) 300 s. Default (a): titles and inserts are short; render time stays
   minutes. Raising it later is a number.
3. **Sizes and fps.** (a) up to 1920×1080, 24/25/30 · (b) add 60 fps and 4K. Default (a); (b) doubles to quadruples
   render time.
4. **Bundle limits.** (a) 50 MB packed, 300 files, 256 KB a written file (NATS's 1 MB payload) · (b) 200 MB for heavy
   3D assets, files chunked. Default (a).
5. **Stills first default.** (a) On for 3D and over 20 s, off otherwise · (b) always On · (c) always Off. Default
   (a): saves a long render when it matters, no extra click for short 2D.
6. **Where renders run.** (a) the native env (one job at a time: waits behind H3) · (b) a new light `code` runner env
   beside it, the memory gate deciding. Default (a) now (no new plumbing); (b) about 6 h more if waits hurt.
7. **Render workers.** (a) 3 · (b) set by phase 0 per host. Default (b) with 3 as the floor.
8. **Writer model.** (a) the Assistant's model, with a Writer chip in Advanced to pick another · (b) its own setting in
   Assistant › In pipelines · (c) fixed to the strongest provider model. Default (a). Tool calling required; seeing
   recommended (without it, no picture check: Create says "Writer can't see").
9. **Token budget per shot.** (a) 300k · (b) 150k · (c) none (the daily caps only). Default (a); the cost line shows
   the estimate first.
10. **Built-in pack always on?** (a) on from the first scan, can be turned off · (b) always on like Magic director.
    Default (a).
11. **Who may add style packs.** (a) admins (as every plugin) · (b) any user for themselves. Default (a).
12. **Sound in phase 6.** (a) Music, and Music + effects, as chained runs · (b) music only. Default (a).
13. **Video takes as page inputs.** (a) later (frames pre-cut by the runner) · (b) in phase 2. Default (a).
14. **Release.** (a) a row on the next alpha's list once the owner says build · (b) its own alpha. Default (a).
15. **The VM fallback for 2D (phase 7).** (a) backlog, after phase 5 · (b) in phase 2. Default (a): it needs no Mac
    but is slow and skips the memory gate's placement.
16. **Allowed build steps** (owner's words). (a) none in v1: data prep runs as JavaScript in the locked page, the AI
    writes plain files the browser loads · (b) a short allowlist run by code_service (e.g. esbuild to bundle
    modules), each a pinned binary with no network. Default (a): nothing new runs outside the page; (b) is about 4 h
    and one more escape surface.

## Calls (mine, 2026-12-06, from the review; the owner may overturn any)

- **Files over NATS capped at 256 KB**, not chunked: `code.ws.*` is core NATS request/reply (RPC, not JetStream) under
  the 1 MB `max_payload`; a page's own files are small, and binaries never travel (keys only).
- **Code hidden from Create until phase 3** by a studio filter on the `code` family, not by registering the pack
  only in fake mode: phase 2's Assistant and helm mcp shots need the real pack on the Mac.
- **No build steps in v1** (open point 16 (a)): the owner said "allowed build steps"; data prep stays in the page.
- **Waiting after a Fix** shows on the Fixing chip ("Fixing 1/3 · waiting"), not back on Preview: the run strip's
  phases never go back within an attempt.
- **"Held"** reuses the dispatcher's paused-batch state (no new status), so a held code run is `queued`, has no
  position and counts against `MaxOpenRuns`.
- **Render workers are the host's**: the Workers chip left Create's Advanced.
- **Pins**: Playwright for Python 1.64.1, the same as web's `@playwright/test`, so the Mac's cached Chromium build
  1248 (and its headless shell) serves both; three.js 0.187.0; `python:3.14.10-slim-trixie`
  ([14-dependencies.md](14-dependencies.md) owns them).

## Decided by the owner

All 2026-12-06 (design notes: the code-shots design memory):

- **The lemo-opuscar way**: AI writes a page with `render(t)`, headless Chromium draws it frame by frame, ffmpeg
  encodes, sound from helmstudio's own models. Owner: "how can i enable creation of video using the approach of
  lemo-opuscar".
- **Our own style guides**: their style docs are CC BY-NC, never copied; their code is MIT, reusable with credit.
- **Code in the VM, rendering on a runner**: owner: "i think its better our code runs inside the vm and rendering done
  on a runner".
- **A new service** for the code workspace: owner: "new service".
- **3D from the start**, 3D only on a GPU runner: owner: "then 3d included".
- **Create first, then Magic**: owner: "yes, create first then magic".
- **More styles as plugin packs**: owner: "also enable adding more theme packs via plugin route".
- **No plugin wrapping lemo-opuscar**: owner: "drop it".
- **Plan it**: owner: "plan the feature".

Next answers go here:

- **2026-12-06, board approved** (owner: "Approve board"): docs/mock/CodeShots.dc.html, frames 1–7, is the spec.
- **2026-12-06, point 1:** the service is `code_service` (owner picked "code_service").
- **2026-12-06, point 2:** max length 20 min (owner: "20 min"), not the 60 s default. Follow-ons to settle in the
  build: render time scales with length (28,800 frames at 24 fps), so long shots render in parallel chunks, keep
  progress per chunk and resume a failed chunk (as row 7's export lesson); the page must draw any time on demand
  (no state built up over time); the token budget and Stills first default are asked separately (points 5, 9).
- **2026-12-06, point 3:** sizes up to 4K (3840 × 2160) and 24/25/30/60 fps (owner picked "Add 60 fps and 4K").
  With point 2 this allows 20 min at 4K 60 fps (72,000 frames): the cost line must show the render time before Generate.
- **2026-12-06, point 4:** a bundle may hold 200 MB and 300 files (owner: "200 mb and 300 files"). Files over the
  256 KB NATS cap go to the object store by key (or are chunked), not inside a message.
- **2026-12-06, point 5:** Stills first is on by default for 3D styles and shots over 20 s, off otherwise; the toggle
  changes it per shot (owner picked the recommended default).
- **2026-12-06, point 6:** renders run in a new light `code` runner env on the Mac, beside the native env, the memory
  gate deciding (owner picked "New light 'code' runner"); about 6 h more than the native env. I changed my default
  from the native env because 20 min shots (point 2) would block H3 runs for long.
- **2026-12-06, point 7:** workers per host, my guess for the owner's Mac (M5 Pro, 20 cores, 64 GB; owner: "guess for
  my mac"): 6 for 2D styles, 2 for 3D (one GPU), about 0.5–1 GB each (≤ 6 GB); phase 0 measures and adjusts; a host
  setting, not in Create.
- **2026-12-06, point 8:** the writer is the Assistant's model, with a Writer chip in Advanced to pick another
  (owner picked the recommended default). Tool calling required; seeing recommended.
- **2026-12-06, point 9:** the token budget per shot scales with length: 300k up to 60 s, rising to 1M at 20 min;
  the cost line shows the estimate first; daily caps still apply (owner picked the recommended default).
- **2026-12-06, point 10:** the built-in pack is on from the first scan and an admin can turn it off (owner picked
  the recommended default).
- **2026-12-06, point 11:** only admins add style packs, as with every plugin (owner picked "Admins").
- **2026-12-06, point 12:** phase 6 makes music (ACE-Step) and effects (Stable Audio, at the page's cues) as chained
  runs, mixed in (owner picked "Music + effects").
- **2026-12-06, point 13:** video takes are page inputs from phase 2 (owner picked "In phase 2"): the runner cuts
  the needed frames (keys in the bundle's inputs), about 6 h more in phase 2.
- **2026-12-06, point 14:** code shots ship in alpha.11 itself (owner: "in alpha.11 itself"), as a row on its list;
  alpha.11 releases only when this is built.
- **2026-12-06, point 15:** no VM render fallback: code shots work only when a renderer is available (owner: "only
  work when rendered is available"); with none, Code shows as unavailable with the reason, the usual way. Phase 7 is
  dropped (backlog by name).
- **2026-12-06, point 16:** the AI may run most tools in the VM, Python included (owner: "allow most tools in the vm
  it may use python as well"). So code_service runs AI-written scripts (Python, Node, esbuild, data tools) for data
  prep and builds; only the static bundle reaches the renderer. Hardening this needs: the scripts run as an
  unprivileged user with no secrets in their environment (the service's own keys stay in a separate process), a
  pre-installed tool set with no package downloads at run time (or a pinned, allowlisted index only), the
  container's internal network only (NATS and the store, through the service, never from the scripts), CPU, memory,
  time and disk caps per job, and a fresh folder per job. Escape tests cover a script reaching the network, the
  store's key, another job's folder or the host.

-
