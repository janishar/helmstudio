# 59 · Code shots: video drawn by code

[← Plan index](../README.md)

Owner, 2026-12-06: "how can i enable creation of video using the approach of lemo-opuscar", then "plan the feature".

**Status:** approved 2026-12-06, building in alpha.11 after the owner's go (release row 14 on
[0.1.0-alpha.11](../release/0.1.0-alpha.11.md); alpha.11 releases only when this is built). Board approved; all 16
open points answered (Decided by the owner, below). Phase 0 (the spike) done 2026-12-06 night:
[code-shots-poc.md](../research/code-shots-poc.md); its numbers and calls are folded in below. Phase 1 (the render
path, dark: API 1.136) built the same night, phase 2 (the writer, API 1.137), phase 3 (Create), phase 4 (Edit) and
phase 5 (style packs and the other four styles) and phase 6 (sound from our models) the same night; their calls are
in Calls made while building.

## The feature

A **code shot** is a video take drawn by code instead of a video model. The AI writes a small web page with one
function, `render(t)`, that draws the picture at second `t`. A headless browser (Chromium with no window) calls it once
per frame and saves each frame; ffmpeg joins the frames into an MP4. The look comes from a **style**: a written guide,
a starter page and its options (five of our own to start). Titles, credits, ink-wash legends, silent-film cards, pop-up
books and toy-town shots: sharp text, exact timing, up to 20 min at up to 4K 60 fps, and the same result every time.

Flow in one line: Create → the AI writes the page (and runs its data scripts) in a locked-down **code workspace** in
the VM → still previews → fixes → a static **render bundle** (the page and its files) in object storage → the Mac's
**`code` runner env** draws it in parallel chunks → a take.

## Boards

[CodeShots](../mock/CodeShots.dc.html) (styled: the boards server on 8455; approved by the owner 2026-12-06, size and
length chips updated the same day for points 2 and 3). Each frame is one 1440 × 900 screen, no scrolling:

1. **Create · Code**: style tiles (thumb, name, 2D/3D badge, "+ Styles"), the style's options as setting chips,
   Text (Title, Credits rows), inputs (Logo, Music) as tiles, size, fps and length chips (here 3840 × 2160, 60 fps,
   20 min), Stills first, Advanced (Writer, Seed), the cost on the Generate key, the render time in place of the total
   ("render ≈ 1 h 35 min · 600k tokens"). The "+ Styles" tile shows for admins only (noted on the board).
2. **Working**: phase chips Writing · Preview · Fixing 2/3 · Rendering, tokens and time left, Stop; the stills strip
   (the latest round ringed, one still still drawing).
3. **Stills first**: "Preview · waiting", six stills, the change line, Fix (its token guess) and Render.
4. **Done**: the take with the Code mark, Made with (style and version, writer, tokens, render time, size), Edit… and
   Code buttons; its right-click menu with Edit code shot…, Re-render…, Download code.
5. **Edit**: the dialog over Create: Change (optional), the style's options, its Text rows (Title, Credits), size (to
   3840 × 2160), fps (24, 25, 30, 60), length, the cost on the key.
6. **Hub › Plugins**: style pack rows (name, version, author, licence, styles count, On / Off, a broken one "Over
   25 MB") and the pack's side panel (its styles with 2D/3D).
7. **Failures**: the run's errors as ErrorNotes (a failed chunk with Retry), the blocked key's reasons ("No render
   runner", "Over 20 min"), "Writer can't see".

The take menu and the pack row are drawn on this board, not as new frames on ContextMenus and Plugins (a link row
goes on those boards when built). Design system: **CodeShot** (StyleTile, StillsStrip, Code mark), in
docs/design-system/components/CodeShot/ and its README; the artifact is republished with the build.

## Sources

- lemo-opuscar, github.com/lemomo-ai/lemo-opuscar: TECHNIQUE.md and core/README.md, read 2026-12-06 (reference data
  only; nothing copied). Its code is MIT; its style docs are CC BY-NC 4.0 (GitHub reports the repo's licence as
  NOASSERTION: mixed licences per folder).
- Our five styles: [docs/research/code-shot-styles.md](../research/code-shot-styles.md) (this plan references it and
  does not repeat it).
- Phase 0 spike: [docs/research/code-shots-poc.md](../research/code-shots-poc.md) (numbers on the owner's Mac, the
  container and escape checks, the calls), code in docs/research/code-shots-spike/.
- Repo: contracts/README.md (Plugins, Skills, Phases, Rules, Two envs on one host), contracts/registry.schema.json
  (paramSchema, `sets`, `rules`, inspector `choices`, workflow, nodeSchema `phases`),
  contracts/plugins/manifest.schema.json, contracts/tools/catalog.json, cli/mcp.go, runner_service/packs/README.md,
  docs/plan/48-upscale.md (a runner pack in the native env), deploy/compose/media-tools.yml (a locked-down container),
  deploy/nats/nats.conf (a NATS user per service), the root Makefile (`runners`, `runner-<env>`), desktop/stack.json
  (the Mac app's envs), docs/plan/58-alpha-11-fixes.md row 7 (long exports: parts with progress and resume).

## Corrections from the scout (2026-12-06, read-only)

1. **The agent loop runs in pipelines_service, not in the new service.** The Egress rule (contracts/README.md, Rules)
   says only pipelines_service ever calls a model provider. So pipelines drives the AI; the new code workspace service
   only does what the AI asks (write a file, run a script, check, stills, pack) and never talks to a model or the
   internet.
2. **Progress steps already exist.** A node may declare ordered `phases` (API 1.36; H3 uses them) and the run strip
   draws one chip per phase (web_service/lib/runs.ts, run-strip tests). Writing · Preview · Fixing · Rendering become
   the render node's phases. No new component. A phase never goes back within an attempt, so a second preview after a
   fix stays in Fixing with its round count (Fixing 2/3).
3. **There is already an estimate route.** `POST /v1/studio/runs/plan` (API 1.25) answers the host, peak and fit. The
   cost line extends `RunPlan` with a `code` block (minutes, render minutes, tokens) instead of a new route.
4. **Choice tiles come from the runner's registry; styles come from plugins.** Inspector `choices` are at most 4
   tiles of 2–8 static options, published by a pack. Style packs are plugins read by studio, so the style picker is a
   Code-specific tile row fed by `GET /v1/studio/code/styles`. The rest of the form (size, fps, length, Advanced) is
   the normal derived form of the `code-shot` workflow.
5. **A param value cannot be a free object today.** `paramValue` (messages/defs.schema.json) is a fixed list of shapes
   (scalars, media, span, voice, rows). A style's options need a new value shape: a flat map of name → scalar.
6. **Skill zips are capped at 5 MB.** A style pack carries fonts and thumbs, so this kind gets its own limits.
7. **The native env takes one job at a time per host**, so a 20 min code render there would block H3 for an hour or
   more. Hence the new light `code` env (point 6): its own runner process beside native, the memory gate deciding.
8. **The render step can add the music itself.** The runner already has ffmpeg; muxing a music take inside the render
   stage gives one take with sound, without the separate mux job (`POST …/takes/{id}/mux`).
9. **NATS has a user per service with fixed subjects**, so the new service gets its own user that can only answer
   `code.ws.*`, and only pipelines may ask it.

## Facts

- **The page contract** (theirs, which we keep in spirit and write in our own words): `window.DUR` (seconds),
  `window.render(t)` (pure: same `t`, same picture, any `t` in any order), `window.READY` (set once fonts and images
  are loaded), optional `window.EV` (timed cue events for sound) and `window.TEXTS(t)` (every text on screen with its
  box, for a reading-time check).
- **Their capture**: viewport 1920×1080 at scale 1 (or a given size); waits up to 180 s for READY; JPEG screenshots
  (fast); one browser per worker, up to 6 workers; grain added in ffmpeg, never drawn in the page (grain in the page
  makes every frame incompressible).
- **GPU in the browser**: ANGLE (Chromium's graphics layer) set to `metal` on macOS. A virtual GPU (most VMs) loses the
  WebGL context, so the VM's stills ask for `swiftshader` (software drawing): it works (phase 0: 0.1–0.4 s a still).
  3D: three.js on WebGL2, rendered at 2× and scaled down for depth of field (at 4K: 1.5×; Metal's limit is 16384,
  SwiftShader's 8192). Playwright's `chromium-headless-shell` draws with Metal on the Mac.
- **Scale**: 20 min at 4K 60 fps is 72,000 frames of 8.3 MP; at 1080p 24 fps, 28,800 frames of 2.1 MP. Phase 0: the
  page screenshot is the cost (~35 ms at 1080p, 50–80 ms at 4K per worker), not drawing or x264; the Mac tops out near
  200 fps at 1080p and 100 fps at 4K, so a light 20 min shot renders in ~3 min (1080p24) or ~12–14 min (4K60).
- **Our rules for every style** (docs/research/code-shot-styles.md): `render(t)` pure, seeded random numbers, no clock,
  no state between frames; assets loaded in `setup()`; the user's text drawn as text; credits only name what the user
  typed.
- **Our first five**: Cutline (2D titles and credits), Brushtale (2D ink wash), Hand Crank (2D silent film), Foldstage
  (3D pop-up book), Tabletop (3D toy town).
- **The precedent**: plan 48's `seedvr2` pack: a native-env pack that fetches a pinned program on first use into the
  runner's cache, reports stage progress, is stopped by killing its child, and is placed by the memory gate.

## What comes in

- **Create: Code** as a choice in the model picker, with styles, options, chips, Stills first, phase chips, cost line
  with the render time.
- **Up to 20 min, up to 4K, 24/25/30/60 fps**, rendered in parallel chunks with progress per chunk and a failed chunk
  resumed, not the whole shot.
- **The code workspace service** (new, in the VM), where the AI writes files and runs scripts (Python, Node, esbuild,
  ffmpeg) in a sandbox, and **the render pack** in a new light **`code` runner env** on the Mac.
- **3D from the start**: three.js shipped with the workspace and inside every 3D bundle; 3D renders only on a runner
  with a GPU.
- **Inputs**: image, audio and video takes (a video's frames cut by ffmpeg, in the workspace for stills and on the
  runner for the render).
- **Edit** on a code take: re-render from its own code (new options, size, fps: no AI, no tokens), or with a one-line
  change (the AI edits the code, then renders).
- **Style packs as plugins**: kind `code-styles`, the five as the built-in pack (on, an admin can turn it off), more
  from `~/.helm/plugins` (admins add them).
- **The Assistant and helm mcp**: `code_styles`, `make_code_shot`, `code_shot_go`, `edit_code_shot`.
- **Sound from our own models** (phase 6): music (ACE-Step) and sound effects (Stable Audio) fitted to the page's cues.

## What does not come in

- **Magic's code-shot block**: plan 60, after this ships (owner: "create first then magic"). It reuses the run, the
  workspace and the tools.
- **NVIDIA rendering**: later (backlog), as Upscale's phase 4. The renderer reads its ANGLE backend from the host
  (`metal` on a Mac; `vulkan` on NVIDIA when added), so it is a flag and a test pass, not a redesign. Until then
  NVIDIA hosts never get a code render.
- **Rendering in the VM**: none (owner, point 15). With no `code` runner up, Code shows unavailable with the reason;
  the VM only draws stills. A VM fallback is a backlog row by name (docs/backlog.md).
- **A plugin wrapping lemo-opuscar**: dropped by the owner.
- **Their style docs**: never copied or reworded (CC BY-NC). **Their code**: not copied either; if a later change
  copies any of it (MIT), NOTICE credits them.
- **Package downloads at run time** (pip, npm: the tool set is pre-installed and the scripts have no network), over
  4K, over 60 fps, over 20 min, voice lines spoken by TTS inside a code shot (a later plan; Magic will lay voice over
  it).

## Design

### How a code shot runs

1. **Create** posts a normal run (`POST /v1/studio/runs`) of the workflow `code-shot`. A client-sent `bundle` param
   is refused (422 "bundle: set by studio"); only the hold/release path below sets it. Studio sees family `code`,
   checks the style, its options, size, fps and length, and **holds** the run: status `queued`, `Run.code.step` =
   `write`. "Held" is the dispatcher's existing state for a paused batch's runs (`snap.held` in `look`,
   dispatcher.go: no host, no position, never released): its query also takes a code run whose step is not `render`.
   A held run counts against `MaxOpenRuns` (it is `queued`).
2. Studio **copies the input takes** into `u/<owner_id>/code/<run_id>/in/` (with its own key), then its outbox sends
   **`cmd.code.write`** to pipelines (keys only, never bytes): run id, owner, style (pack, name, version), prompt,
   options, texts, the copied inputs' keys and kinds (image, audio, video), size, fps, length, stills first, writer
   model, token and call budgets; for an edit, the earlier bundle's key and the change line.
3. **pipelines** runs the agent: the system prompt is our page contract and rules plus the style's guide; the tools
   are the workspace's (`edit_file` (find and replace, each find exactly once, nothing written on a failed edit;
   2026-12-06), `write_file`, `read_file`, `list_files`, `run`, `check`, `stills`, `finish`); each call may write
   32000 output tokens (8192 for a provider that refuses that). The starter guard: a finish with the style's starter
   page unchanged is answered once, then fails the shot (`Page unchanged: the writer did not use the prompt`;
   contracts/README.md "Code shots: the writer"). Caps: a token
   budget scaled with length (300k up to 60 s, rising in a straight line to 1M at 20 min), 40 tool calls per segment,
   3 fix rounds after the first preview. **Long shots in segments**: over 60 s the writer first writes `timeline.json`
   (segments of at most 60 s, each a scene module `scenes/<k>.js` sharing the style's helpers), then writes and checks
   one segment at a time with its own stills, so no context holds the whole shot; `render(t)` picks the segment by
   `t`. Each step publishes **`evt.code.step`** (phase, round, segment, stills keys, tokens so far). Studio's
   projector (durable `studio-code`) turns each into the run's `progress` event with `phase_id` (write, preview, fix,
   render) and `step`/`of` (the round), so the run strip (web_service/lib/runs.ts `track`) draws the phase chips with
   no new component, and updates `Run.code`.
4. The **code workspace** (code_service) answers each tool over core NATS request/reply (`code.ws.<op>`): plain RPC,
   not JetStream, nothing stored; a lost answer is a tool error the agent sees. NATS `max_payload` is 1 MB
   (deploy/nats/nats.conf), so a file written or read through a message is capped at 256 KB; larger files (script
   outputs, input takes, fonts) never travel: they are made in the workspace or fetched from the store by key, and
   stills travel as keys. `run` executes a script in the sandbox below. `stills` draws chosen times with SwiftShader
   and stores JPEGs under the run's key prefix; a model that sees gets them as pictures; every model gets the page's
   errors, `DUR`, the text-reading check.
5. **Stills first on** (default for 3D styles and shots over 20 s): the run waits in phase Preview with the stills;
   the user picks Render, or Fix with one line (`POST /v1/studio/runs/{run_id}/code` {action: render | fix, note}).
   After a Fix round the run waits again with the new stills, every round until Render or the 3-round cap (then
   Render only). Phases never go back within an attempt, so that wait shows on the Fixing chip ("Fixing 1/3 ·
   waiting"). Off: the agent goes on by itself.
6. `finish` → the workspace **packs the bundle** (`u/<owner_id>/code/<run_id>/bundle.zip` and `manifest.json`;
   multipart upload above 16 MB) and pipelines publishes **`evt.code.done`** {bundle key, manifest summary, tokens} or
   `evt.code.failed` {detail}.
7. Studio checks the bundle key is under `u/<owner_id>/code/<run_id>/`, fills the run's `code/render` node `bundle`
   param with it (the only writer of that param), sets step `render` and **releases** the run: the dispatcher places
   it as any run (queue, host memory gate) on a host's `code` env. The runner refuses a bundle key not under the run
   owner's `u/<owner_id>/` (failed, "Bundle not yours").
8. The **render runner** draws it in chunks (below) → `evt.run.output` → the take, with `Take.code`.

Stop at any step cancels the run (writing, fixing, or waiting at the stills): before render, studio sends
`cmd.code.stop` (pipelines stops the agent; the workspace kills the job's scripts and drops its folder); during
render, the runner kills the browsers and encoders. Another user's run or take is 404.

### Contract (next API minor: 1.136, or the next free one when built)

- **The page contract and the bundle**: a new README section "Code shots" (normative) and
  `contracts/code/manifest.schema.json`:
  - `format` 1, `entry` (`index.html`), `width`, `height`, `fps`, `duration_s`, `dim` (`2d` | `3d`), `seed`.
    Enums: size one of 1920×1080, 1080×1920, 1080×1080, 1280×720, 3840×2160, 2160×3840; `fps` one of 24, 25, 30, 60;
    `duration_s` 2–1200.
  - `style` {pack, name, version}, `writer` {provider, model} (null for a re-render), `libs` [{name, version}]
    (three.js and our helper lib, pinned).
  - `files` [{path, bytes, sha256}]: plain relative paths, at most 300 files and 200 MB packed.
  - `inputs` [{take_id, path, kind: image | audio | video}]: images and audio copied into the bundle at pack time; a
    video stays a store key (`key`, not copied) and the page reads its frames from `inputs/<name>/<frame>.jpg`, cut
    by the runner at render (only the frames the page's `needs` list asks for, or all at the shot's fps).
  - `options` (the style's values), `options_schema` (the style's options schema as it was, so a re-render checks
    new values with the style or its pack off), `texts` (the user's fields), `segments` [{from_s, to_s, module}]
    (shots over 60 s).
  - `events` [{t, type}] (optional, from `window.EV`, for sound in phase 6).
  - The page reads `width`, `height`, `DUR` (seconds), options, texts and inputs from `helm.json` in the bundle at
    load and draws in relative units (fractions of width and height, seconds as fractions of `DUR`), so a re-render
    with new options, size, fps, length or texts needs no AI. A style's starter page does this; the guide says so.
    `render(t)` must draw any `t` cold (no state built over earlier frames): chunks start anywhere.
- **The registry**: the `code` family's fixtures (`contracts/fixtures/registry/code.{nodes,workflows}.valid.json`)
  on env `code`. Node `code/render` {bundle (string, set by studio, hidden in Create), style (string), options (new
  type `options`: a flat map of scalars checked against the style's schema), width, height, fps (24, 25, 30, 60),
  frames, music (media: audio, optional)} → Video; `phases` write, preview, fix, render. Workflow `code-shot`
  ("Code", media video, `action` "Code"). The value shape `optionsValue` joins `paramValue`.
- **Messages** (new, each with a valid and an invalid fixture): `cmd.code.write`, `cmd.code.stop`, `evt.code.step`,
  `evt.code.done`, `evt.code.failed`; `req.code.ws` (one schema, `op` = open | write | read | list | run | check |
  stills | pack | drop). The render's `progress` carries `chunk` {k, of} and `chunks_done` [{k, key, sha256}]. NATS
  (core request/reply, not JetStream): user `code` subscribes `code.ws.*` only, publishes nothing
  (`allow_responses: true`, so it can answer only the request in hand), no JetStream; pipelines may publish
  `code.ws.*` and `evt.code.>`; studio publishes `cmd.code.>` and consumes `evt.code.>` (durable `studio-code`); the
  Mac's `runner-mac-code` user as the other runner users.
- **Egress** (contracts/README.md, "What leaves the machine" and `PipelineEgress`): the code agent gets an entry like
  any agent node: `where`, `provider`, `model`, `fields` (`prompt`, `texts`, `options`, `tool:stills` for the still
  pictures, `tool:check`, `tool:run` output, the style guide), `per_row {calls: the shot's call cap, tokens: the
  shot's budget}`. With a remote provider picked as writer, the prompt, texts, script output and stills go to it
  (listed in the run's egress). With the deployment's remote switch off, the writer must be a local tool-calling
  model (a server model that passes the host rule); a remote pick is refused (422 "Writer is remote: remote is off").
- **HTTP** (openapi):
  - `Run.code` {step: write | preview | fix | wait | render, round, segment, segments, stills: [{t, url}],
    tokens_in, tokens_out, budget, writer, note, chunks: {done, of}}: absent for other runs.
  - `RunPlan.code` {write_s, render_s, tokens, budget, workers, peak_gb, fits}.
  - `POST /v1/studio/runs/{run_id}/code` {action: render | fix, note?} → 202 (409 when not waiting).
  - `GET /v1/studio/code/styles` → the styles that are on: name, title, dim, thumb url, pack, version, options
    schema, inputs, texts.
  - `Take.code` {style, pack, version, dim, writer, tokens, run_id}; `GET /v1/studio/takes/{take_id}/code` →
    {manifest, url (the bundle zip, signed 10 min)} for Download code.
  - `POST /v1/studio/takes/{take_id}/code-edit` {change?, options?, texts?, width?, height?, fps?, length_s?, plan?}
    → 202 {run_id} (with `plan: true`, the plan). No `change`: render only, 0 tokens (new options or texts are
    written into the copy's `helm.json`, checked against the manifest's `options_schema`). Not a code take: 422 "Not a
    code shot".
  - Retry of a failed code run (the existing retry path) renders only the chunks not in `chunks_done`.
  - `POST /v1/studio/runs` with a `bundle` param on a `code/render` node: 422 "bundle: set by studio".
- **Errors**, always `{"detail"}` in plain words: "Style is off: Plugins", "Options: <name> <reason>", "No render
  runner: start helmstudio on the Mac", "3D needs a GPU host", "Over 20 min", "Over 4K", "Page error: <first line>",
  "Too slow: 5 s on one frame", "Chunk <k> failed: <reason>", "Script: <first line>", "Writer can't use tools: pick
  another model", "Token budget spent".

### The code workspace service

- **Name** `code_service`, folder `code_service/`, images `helmstudio/code` and `helmstudio/code-exec` (the sandbox
  sibling, from the same folder), compose file `deploy/compose/code.yml`. Python 3.14 on the Debian slim image
  (Playwright's Chromium does not run on Alpine's musl), Playwright for Python with its `chromium-headless-shell`,
  three.js and our helper lib (MIT, with their licence files). Its own pyproject, lockfile, Dockerfile, Makefile,
  `.env.example`, tests. Versions in [14-dependencies.md](14-dependencies.md).
- **The tool set** for the AI's scripts, pre-installed in the `code-exec` image in `/opt/tools`, apart from the
  service's own venv: Python (its own venv with numpy, pandas, pillow, shapely, scipy, fonttools), Node with esbuild,
  ffmpeg.
  Nothing is installed at run time: pip and npm have no index and the scripts have no network. A new tool is an image
  change with a pin.
- **Object store**: its own scoped identity `code` (keys `s3_code_access_key_id` / `s3_code_secret_access_key` from
  `.tools/make-secrets`, as the `runner-<h>` ones, with a policy `code`): get and put only under `u/*/code/*`, no
  delete, no list, nothing else. Studio copies the input takes into the run's `in/` folder first, so it never needs
  `u/*/runs/*`.
- **It does**: open a workspace for a run (copies the style's starter, fonts and libs; fetches the inputs; cuts a
  video input's frames for stills), write/read/list files, `run` (a script, below), `check` (loads the page, collects
  errors, reads `DUR`, `READY`, `TEXTS`), `stills` (draws given times to JPEG), `pack` (manifest, hashes, zip,
  upload), `drop`. Style packs are read from the plugin folders mounted read-only (`/plugins`, `/helm-plugins`), the
  version checked against the request.
- **The sandbox**: two kinds of untrusted code run here, the AI's scripts and its page. Layer by layer:
  1. **Two containers** (phase 0: OrbStack's default seccomp refuses user namespaces, so no bubblewrap; see the
     poc). `code_service` (user `code`) holds the secrets (S3 and NATS files under `/run/secrets`, mode 0400) and is
     the only thing on the network; it never runs AI code. **`code-exec`** runs every script and the stills browser:
     `network_mode: none`, no secrets, the default seccomp, read-only root, all capabilities dropped but SETUID,
     SETGID, CHOWN, FOWNER and KILL for its small agent, which answers code_service over a Unix socket in a 0700
     folder of the shared work volume (same uid on both sides; job users cannot reach it). Each job runs as a **job
     user** (`job0`…`job7`, one per slot, no login) via `setpriv --no-new-privs --inh-caps=-all`, with a cleared
     environment (only `PATH`, `HOME`, `LANG`); its file view is the container's (tool set, `/usr`) plus its own job
     folder (0700): no secrets exist there, other jobs' folders are closed by uid. Cleanup is `kill -9 -1` as the
     slot's user. Nothing listens on code-exec's loopback.
  2. **Network**: code_service sits only on an internal network (`code-net`, `internal: true`) that reaches NATS and
     the object store's S3 port (through `code-s3`, a forwarder: SeaweedFS stays off code-net); no Kong, no Postgres, no studio, no internet. code-exec has no network at all, so a script or
     browser reaches neither NATS nor the store nor the internet; only the service process moves bytes, by key, under
     the run owner's prefix.
  3. **The page**: Playwright serves the workspace's files on a made-up origin (`https://bundle.helm/`) by answering
     each request itself (route fulfil): there is no port to reach. Every other request is aborted; WebSockets
     refused; service workers blocked; a dead proxy (`--proxy-server=127.0.0.1:9 --proxy-bypass-list=<-loopback>`),
     DNS mapped to nothing (`--host-resolver-rules`), `--webrtc-ip-handling-policy=disable_non_proxied_udp` and
     `RTCPeerConnection` deleted by an init script catch anything that slips past. Chromium runs in code-exec as the
     job user, with Playwright's `--no-sandbox` (no user namespaces there; the container has no network and no
     secrets). Fresh profile per run, deleted after.
  4. **Scripts** (`run` {tool: python | node | esbuild | ffmpeg, args, timeout_s}): one at a time per job, in code-exec,
     from the job folder, answering {exit, the last 8 KB of stdout and stderr, files changed}. Per job: CPU 2 cores
     (`taskset`) and 300 s CPU (`RLIMIT_CPU`), 600 s wall, 2 GB memory (its process tree's RSS watched and killed past
     it, as the runner does), 128 processes (`RLIMIT_NPROC` on its own job user, so a fork bomb hits only it), no core
     files, 200 MB a file (`RLIMIT_FSIZE`) and 1 GB per job folder (checked after each script and on a timer; over it
     the job stops, "Disk cap"). The container's work tmpfs is capped (4 GB, half its memory limit) so all jobs together cannot fill the host or starve the agent.
  5. **Files**: plain relative paths only (no `..`, no absolute paths, no links: links in a job folder are refused at
     pack), text types for writes over NATS (`.html .js .mjs .json .css .md .txt .svg .py .csv`), 256 KB a written
     file; scripts may make binaries of the bundle's types (`.png .jpg .webp .svg .json .bin .wav .mp3 .woff2`),
     checked at pack; at most 300 files and 200 MB in the bundle.
  6. **Fresh folder per job** (`/work/<slot>/<run_id>/`, mode 0700, owned by the slot's job user), dropped at the
     end, on Stop, or after 1 hour idle; a slot is reused only after its folder is gone and its processes killed.
  7. **Container limits** (both): read-only root, no Docker socket; code_service non-root; code-exec's work volume a
     tmpfs (4 GB), `mem_limit` 8 GB, `pids_limit` 1024, 4 CPUs; per op: check 30 s, a still 10 s, stills 60 s.
  8. **Owner**: every key the service reads or writes must start with the request's `u/<owner_id>/`; anything else
     is refused and logged.

  Phase 0 checked: bubblewrap needs a seccomp profile that allows user namespaces (and `systempaths=unconfined` for
  its own `/proc`); relaxing that on the container holding the secrets was rejected, so the sibling `code-exec` above
  is the design (poc, decision 10).

### The render runner (a pack, `code`, in the new `code` env)

- **Picked: a new light runner env `code`** beside native (owner, point 6), so a long code render never waits behind
  or blocks H3, and still gets the queue, the host memory gate, progress, Stop and host placement as any env. Its
  own uv project `runner_service/envs/code` (the runner core plus Playwright, no torch: a small venv, its own
  lockfile); `make runners` gains `runner-code` (`HEALTH_PORT_code` 8094, `runner-mac-code` NATS user and pid/log
  files as the others); the Mac app's desktop/stack.json gains `{env: code, venv: code, healthPort: 8194}` and
  bundles the venv; the memory gate ("Two envs on one host" becomes "envs on one host") admits it with its
  `peak_gb`. Pack folder `runner_service/packs/code/`: `model.yaml` (`runtimes: {code: {env: code}}`, no variants:
  no weights), `code.py`, `workflows/1-code-shot.json`, `GOTCHAS.md`. The pinned `chromium-headless-shell` fetched on
  first use (or `make code-render`) into the runner's cache, as ComfyUI is (phase 0: the shell draws with Metal and
  uses a third of new headless's memory).
- **Steps**: refuse a bundle key not under the run owner's `u/<owner_id>/code/`; fetch the bundle; check the manifest
  and every file's hash (a mismatch fails the run, "Bundle changed"); cut a video input's frames with ffmpeg; launch
  Chromium headless with `--use-angle=metal` (host setting; `vulkan` later on NVIDIA), Chromium's own sandbox kept on
  (`chromium_sandbox=True`: Playwright passes `--no-sandbox` otherwise), the same request rules as the workspace
  (made-up origin, all else aborted, dead proxy, DNS to nothing, the WebRTC flags and init script, fresh profile); wait
  for READY (60 s cap).
- **Chunks**: the frames split into chunks of `clamp(length ÷ workers, 2 s, 30 s)` (so a short shot still uses every
  worker; at most 720 frames at 24 fps, 1,800 at 60); W workers (one browser each) take chunks from the list, call
  `render(t)` per frame and take a JPEG (q 90) screenshot, piping to an ffmpeg per chunk (libx264 `veryfast`, CRF 16,
  `-threads 2`, yuv420p, BT.709, closed GOP of 2 s (alpha.11 row 41: CRF 18, ref 3, untagged BT.601, as LTX takes), the same settings every chunk; grain added in ffmpeg when the style
  asks). Each finished chunk is put to `u/<owner_id>/code/<run_id>/chunks/<k>.mp4` and reported (`chunks_done` with its
  hash). At the end the chunks are joined by stream copy (ffmpeg concat) and the music take muxed (cut or faded to the
  length). Progress `render chunk k/K · n/frames`. A failed chunk fails the run with its number; Retry skips the chunks
  already done (hash checked), as alpha.11 row 7 does for long exports.
- **Workers**: a host setting, not in Create: on the owner's Mac (M5 Pro, 20 cores, 64 GB) 8 for 2D and 6 for 3D
  (phase 0: 2D 188 fps at 1080p24, 100 at 4K60; 3D 155 and 89; more workers add ≤ 7 %); fewer when the memory gate
  says so (`RunPlan.code.workers`).
- **Egress on the Mac** (no container wall here; phase 0 tried every path by hand, none got out): Chromium's own
  sandbox on; HTTP and its kin blocked twice (the route rules, and independently the dead proxy with
  `--proxy-bypass-list=<-loopback>` plus DNS to nothing; worker and iframe fetches included); WebRTC blocked twice
  (`--webrtc-ip-handling-policy` and `--force-webrtc-ip-handling-policy`, both `disable_non_proxied_udp`: no ICE
  candidates; Chrome for Testing honours the first, the headless shell only the second (phase 1); and an init script,
  which also runs in iframes, deletes `RTCPeerConnection` and its `webkit` alias). `sandbox-exec` is dropped: it cannot nest with Chromium's sandbox (the renderer
  crashes). No AI script ever runs on the Mac: only the static bundle.
- **Caps**: 5 s for one frame (10 s at 4K); a chunk at most 60 s + 4 × its planned time (at least 60 s + 0.25 s a
  frame); the browsers' process trees watched, killed past the planned peak + 50 %; JS heap capped. Any cap → failed
  with the reason.
- **Memory plan** (`peak_gb`, from phase 0, encoders included): 2D `0.5 + workers × (0.3 + 0.14 × mp)`, 3D `0.5 +
  workers × (0.4 + 0.15 × mp)` (4K60 2D at 8 workers: 12.2 GB planned, 9.6 measured); workers lowered until it fits.
  **Time**: `frames ÷ min(workers × 1000 ÷ (25 + 5 × mp + style_ms), 300 ÷ √mp) + 1 s`, `style_ms` the style's measured
  draw time per frame at that size (its manifest's guess until measured).
- **3D only with a GPU**: the node's `dim` from the manifest; a 3D run is eligible only on a host whose runtime has a
  GPU device (the Mac's `code` env). The fake runner's `echo-code` makes a fixed MP4 (in two chunks) for tests.
- **No renderer, no Code**: with no `code` env up on any host, Create shows Code greyed with "No render runner" and
  the key blocked, the usual unavailable way; no VM render.

### Style packs (plugin kind `code-styles`)

- A folder (or `.zip`) with `plugin.json` (`kind: code-styles`, `format` 1, `title`, `version`, `author`, `licence`,
  `source`) and `styles/<name>/`: `GUIDE.md` (our guide), `index.html` and its `.js` (the starter page), `thumb.webp`
  (16:9, 480 px), optional `fonts/` (`.woff2 .ttf .otf`, OFL) and `assets/` (`.png .jpg .webp .svg .json`).
- Each style in the manifest: `name`, `title`, `dim` (`2d` | `3d`), `for` (one line), `options` (ParamSchema subset:
  enum, int, float, bool, with `label`, `default`, `min`/`max`, `option_help`, `sets` and `rules`, at most 12),
  `inputs` [{name, label, accepts: image | audio | video, optional}], `texts` [{name, label, max, rows?}].
- **Static files only**: nothing in a pack ever runs outside the locked render page (a pack ships no scripts for the
  workspace's `run`). Same discovery as skills (built-in `plugins/`, then `~/.helm/plugins/`; Rescan; off until an
  admin turns it on; `needs_newer`, `broken` rules; yours wins over a built-in of the same name). Only admins add or
  turn on packs, as with every plugin. Limits: 25 MB a zip, 400 entries, 60 MB unpacked, plain relative paths, no
  links (a zip with a `..` path, an absolute path or a link entry is `broken`, never unpacked).
- **When**: phase 2 adds the kind, the pack manifest schema and the scan of the built-in `plugins/` only (the
  built-in pack with Cutline). Phase 5 adds `~/.helm/plugins/` (folder and `.zip`) and the Plugins page rows.
- The **built-in pack** `plugins/code-styles/` holds the five, written from docs/research/code-shot-styles.md. It is
  on from the first scan (as Magic director): Code needs at least one style. An admin can turn it off.
- Studio keeps pack rows in its `plugins` table (as every kind) and answers `GET /v1/studio/code/styles` from the
  packs that are on; options are checked by studio's existing param checker (sets, rules) before a run is held.

### Create (board frames 1–4)

- **Model picker**: `Code` (from the `code-shot` workflow; video icon). Picking it shows:
  - **Style tiles** (thumb, name, 2D/3D tag), three to a row; the last, "+ Styles", only for admins (opens Hub ›
    Plugins).
  - **The style's options** as chips with popups (enum, number, slider), `sets` applied on pick, `rules` shown under.
  - **Size, fps, length** chips with popups (1920×1080, 1080×1920, 1080×1080, 1280×720, 3840×2160, 2160×3840; 24, 25,
    30, 60; 2 s–20 min).
  - **Prompt**; the style's **text fields** (Title, Credits rows); its **inputs** (Logo, Music, a video) from the take
    picker.
  - **Stills first** toggle: on by default for 3D styles and shots over 20 s, off otherwise; the toggle changes it per
    shot. **Advanced**: Writer (the Assistant's model by default, another pick here), Seed. No Workers chip: render
    workers are the host's.
  - **Cost line** on the Generate key from `RunPlan.code`: `≈ 3 min · 90k tokens`; once the render is over 10 min it
    shows the render instead of the total: `render ≈ 1 h 35 min · 600k tokens`. The key is disabled with the reason when
    it does not fit (`No render runner`, `Over 20 min`).
- **Hidden until phase 3**: from phase 1 studio leaves the `code` family out of the workflows it offers Create's
  model picker (one filter, removed in phase 3); the Assistant and helm mcp reach it from phase 2. (Picked over
  registering the pack only in fake mode: phase 2 needs the real pack on the Mac.)
- **While it runs**: the phase chips; in Preview with Stills first, the stills strip with Render and Fix; in
  Rendering, `chunk k/K` with the time left.
- **Dialogs fit one screen**: options are chips with popups; credits rows are the only list that scrolls.

### Edit, menus and the Gallery (board frames 4–5)

- **Edit…** on a code take: the change line (optional), the style's options, its Text rows (Title, Credits), size
  (to 4K), fps (24, 25, 30, 60), length; the cost on the key. With no change it re-renders from the take's bundle (0
  tokens: new options and texts go into `helm.json`, checked against the manifest's `options_schema`); with one, the
  AI edits that bundle, then renders. The new take has the old one as its parent (same stack).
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
  → {run_id} or the plan; card `run` (the ask rule: tokens and minutes, render minutes when long). Then `wait_run`,
  `get_take` as today.
- `edit_code_shot` {take_id, change?, options?, texts?, width?, height?, fps?, length_s?, plan?} → {run_id} or the
  plan; card `run` (no `change`: 0 tokens).
- `code_shot_go` {run_id, action: render | fix, note?}: with Stills first, after looking at the stills (`wait_run`
  returns `code.stills`; `look_at` sees them), Render or Fix; no card (the run was already approved).
- A one-line card in the Assistant's prompt names the styles that are on; a short guide `code-shots` (skill, built in)
  tells it when a code shot beats a video model (titles, text, diagrams, exact timing, long explainers).

### Cost and estimate

- **Tokens**: the style's running average per minute of shot from past shots (first: a fixed guess per style in its
  manifest, e.g. 80k in, 20k out for 60 s), plus about 1.5k per still to a model that sees; capped by the shot's
  budget (300k up to 60 s, rising in a straight line to 1M at 20 min; over it the run fails "Token budget spent",
  its bundle kept for a Fix). Spent tokens go to the same spend table as the Assistant's, tagged `code`; the
  Assistant's daily caps count code shots too.
- **Minutes**: writing (the average, by segments) + render (frames × ms per frame of that style at that size ÷
  workers, plus encode) + queue. The render time is always in `RunPlan.code.render_s`; the key's line shows it in place
  of the total once over 10 min.
- **Scale** (phase 0, the Mac, light test pages; real styles add their draw time per frame): 20 min at 1080p 24 fps
  ≈ 3 min (2D at 8 workers, 3D at 6); 20 min at 4K 60 fps ≈ 12 min (2D) and 13.5 min (3D); a heavy 4K60 style nearer
  30–45 min. A 20 min 4K60 take is 2–2.5 GB (CRF 16).

## Phases (each ships alone, smallest useful first)

| # | Phase | Hours | Ships | Gates |
|---|---|---|---|---|
| 0 | **Spike** (done 2026-12-06 night, ~3 h: [poc](../research/code-shots-poc.md)): a 2D and a 3D test page at 1080p24 and 4K60 on the Mac with Metal, workers 1–12, capture and encoder variants, 30 s chunks joined clean, determinism; SwiftShader stills in a slim container; bubblewrap refused by OrbStack's seccomp → `code-exec`; escape tries by hand; `sandbox-exec` dropped; pins checked | 3 | numbers for the formulas and workers, the pins, `code-exec` | none (no repo code) |
| 1 | **Render path, dark** (built 2026-12-06 night, API 1.136; the dispatcher's code lane moved to phase 2's first item, see Calls made while building): contract (manifest with the size, fps and length enums, page contract, `code` family fixtures on env `code`, `optionsValue`, phases, chunk progress), the `code` env (`envs/code`, `make runner-code`, NATS user, health port, desktop/stack.json and the Mac app's bundle, memory gate with a third env), the `code` pack (fetch, check, chunks, workers, encode, join, mux, resume, caps, progress, Stop, the Mac egress locks), `echo-code`, goldens and escape tests (the spike's `escape.html` as the seed); studio leaves `code` out of Create's picker | 25 | a bundle in object storage renders to a take, in chunks, resumable (tests only) | runner `make test lint`, desktop tests, contracts-check, contract tests for runs |
| 2 | **Workspace and agent, API**: first the dispatcher's code lane (a code run beside another env, its own reservation in the memory gate; `simulate` and the dispatch fixtures), then code_service and its `code-exec` sibling (two containers, tool set, the exec agent on a Unix socket, job users and caps, its NATS user and S3 identity, ops incl. `run`, stills, multipart pack), plugin kind `code-styles` (manifest schema, scan of the built-in `plugins/` only) with Cutline, pipelines' agent loop (segments for long shots, scaled budget and call caps, egress entry), video inputs (frames cut in the workspace and on the runner), studio's input copy, hold (held state), projector and release, `cmd/evt.code.*`, `Run.code`, `Take.code`, `RunPlan.code`, `GET …/code/styles`, `…/runs/{id}/code`, `…/takes/{id}/code`; `code_styles`, `make_code_shot`, `code_shot_go` for the Assistant and helm mcp | 48 | code shots from the Assistant and helm mcp | code, pipelines, studio, runner `make test lint`; contracts-check; new contract tests; script escape tests; full `make test` at the end |
| 3 | **Create**: board frames 1–4; Code in the picker (the phase 1 filter removed; greyed with the reason when no renderer), style tiles, options with sets and rules, chips to 4K, 60 fps and 20 min, text fields, inputs, Stills first default, stills strip, phase chips with chunks, cost line with render time; design system | 17 | Code in Create | web `make test lint`; browser check on the test stack |
| 4 | **Edit**: `…/takes/{id}/code-edit`, the Edit dialog, `take.code_edit` and `take.code_download`, Gallery detail, `edit_code_shot`; menus board frame | 8 | Edit and Download code | studio, web, pipelines; contract tests touched |
| 5 | **Style packs as plugins, the other four styles** (built 2026-12-06 night): `code-styles` packs from `~/.helm/plugins` (folder, `.zip`), Plugins page rows; Brushtale, Hand Crank, Foldstage, Tabletop (guide, starter, thumb, options) with a golden each | 16 | five styles; packs you can add | studio, web; contracts-check; pack goldens |
| 6 | **Sound from our models** (built 2026-12-06 night): a Sound chip (Off · Music · Music + effects): ACE-Step music from the style's sound line fitted to the length, Stable Audio effects at the page's `events`, mixed and muxed, as chained runs (as Draft, then upscale) | 10 | code shots with sound | studio, runner, web; full `make test` |
| 7 | *Later*: NVIDIA (`--use-angle=vulkan`, the same goldens on a paid GPU session) | 4 | backlog | — |

**About 127 h for phases 0–6** (phase 0 took 3 h of its 8; phase 1 −1 h for no `sandbox-exec`; phase 2 +2 h for the
`code-exec` agent; was 131 h, and 94 h before that: +2 phase 0, +12 phase 1 for the `code` env (6) and chunked,
resumable renders with the new sizes (6), +22 phase 2 for scripts and their sandbox (10), video inputs (6), segmented
writing (4) and large files (2), +1 phase 3). Order: 0 → 1 → 2 → 3, then 4 and 5 in parallel (own worktrees), then 6,
all in alpha.11; 7 from the backlog. The VM render fallback is dropped (backlog by name). Magic's block is plan 60 after
phase 4.

## Tests

- **Contract**: every new schema with a valid and an invalid fixture (a size, fps or length outside the enums is
  invalid); check.py keeps `optionsValue`, the manifest and the style pack manifest honest; `test_packs` checks the
  `code` fixtures on env `code`.
- **Contract tests** (helmstudio-test, fake mode): make a code shot end to end with the fake writer and `echo-code`;
  Stills first waits, Render and Fix move on, and after a Fix it waits again; Stills first defaults (3D or over 20 s
  on); Stop in each phase, including while Fixing, while waiting at the stills and mid-chunk; Edit with and without a
  change (texts too, 0 tokens); a style turned off is refused; options outside the schema 422 with the param named;
  over 20 min and over 4K 422; a held run counts against `MaxOpenRuns` (the next create is 409); no `code` env up →
  Code unavailable with "No render runner".
- **Chunks**: a long fake shot reports chunk progress; a chunk made to fail fails the run with its number; Retry
  renders only the missing chunks (the done ones' hashes checked, a changed one re-rendered); the joined MP4 has the
  planned frame count.
- **Isolation (404)**: another user's run (`…/runs/{id}/code`), take (`…/takes/{id}/code`, `…/code-edit`) and
  bundle; a `cmd.code.write` naming another owner's key is refused by code_service; RLS on the new rows.
- **Forged bundle**: `POST /v1/studio/runs` with a `bundle` param is 422; a render command whose bundle key is under
  another owner's `u/<owner_id>/` is refused by the runner; a bundle whose file hash does not match its manifest
  fails ("Bundle changed").
- **Scoped access**: code_service's S3 identity cannot get or put outside `u/*/code/*`; NATS user `code` cannot
  publish anything but the reply to the request in hand (a publish to `evt.>`, `cmd.>` or `code.ws.x` is refused);
  a write over 256 KB through a message is refused.
- **Script escapes** (each must fail, from Python, Node and an ffmpeg command line): a fetch, DNS lookup or socket to
  a public site, to `host.docker.internal`, to Kong and Postgres by name, to NATS and the object store (by name and
  by IP), to `127.0.0.1` of the container; reading `/run/secrets/*`, the service's environment (`/proc/<service
  pid>/environ`) or its code; reading or writing another job's folder (a second job running at once); a link or
  `..` out of the job folder, then packed; `pip install` and `npm install` (no index, no network); a fork bomb (only
  its own job dies, the other job and the service answer); filling the disk (stopped at 200 MB a file and 1 GB a job,
  the other job unharmed); a memory bomb and a CPU spin (killed, the reason given); a process left behind after
  the script ends (killed with its namespace); `ptrace` of the service; the Docker socket and host paths not present.
- **Page escapes** (each must fail, in the workspace and in the runner): `fetch` to `127.0.0.1`, to
  `host.docker.internal`, to Kong and Postgres by name, to a public site; `<img>`, CSS `@import`, `sendBeacon`, a
  WebSocket, WebRTC (STUN, to a literal IP too, and a fresh iframe's `RTCPeerConnection`), a service worker, a fetch
  from a Web Worker, an iframe with `srcdoc` or a `data:` URL, `<link rel=prefetch>`, `window.open`, `file://`, DNS
  prefetch; Chromium's environment holds no secret.
- **Style packs**: a zip with a `..` path, an absolute path or a link entry is `broken` and never unpacked; over the
  size or entry limits is `broken` with the reason.
- **Caps**: an endless loop in `render(t)` (5 s), READY never set (60 s), a memory bomb (killed, the reason given), a
  page error at load (the first line in the error); a page that only draws right in order (state kept between
  frames) is caught by the cold-`t` check (`check` draws times out of order and compares).
- **Goldens** (determinism): each built-in style's sample bundle rendered twice → the same frame hashes on the same host
  for 3D (2D canvas may move 1 of 255 on a few anti-aliased pixels between a cold and a warm page: phase 0); chunked and
  unchunked renders the same frames within the tolerance; the same frames encode to the same chunk file; against the
  kept golden, mean absolute difference under 1.0 of 255 per frame (GPU drivers may move a bit); a 2D golden at 4K60 for
  2 s.
- **Agent** (pipelines pytest with a scripted fake model): caps hold (calls per segment, 3 rounds, the scaled token
  budget), a long shot is written in segments, a model without tools is refused, a model that can't see gets text
  checks only.
- **Web** (vitest): the Code form from a style schema, sets and rules, the size, fps and length chips (4K, 60, 20
  min), Stills first default, the stills strip, the cost line with render time, chunk progress, the menus.

## Risks

- **The AI writes weak pages.** Mitigation: strong style guides, starter pages that already work, stills and a fix
  loop, Stills first, segments for long shots. The writer model matters most.
- **A sandbox hole, now wider: the AI runs Python and Node.** Mitigation: the scripts and browsers have no network and
  no secrets (the `code-exec` container with no network, job users, the service the only process on the network),
  per-job caps, a fresh folder per job, no packages at run time, only static files leave for the Mac, and the escape
  tests in the gate; Chromium and the tool set kept current with each pin move.
- **Long renders**: 20 min at 4K 60 fps is 1.5–2 h of the Mac's CPU and GPU. Mitigation: the cost line shows the
  render time first, chunks resume after a failure, the `code` env keeps H3 free, workers fit the memory gate.
- **GPU differences break the goldens.** Mitigation: a tolerance, hashes only on the same host.
- **A third env on the Mac** makes memory tighter. Mitigation: the code env is light (no weights), placed by the
  memory gate with an honest `peak_gb`, fewer workers at 4K.
- **Chromium updates** may change ANGLE behaviour on Metal: pin the headless shell; move the pin only after the
  goldens pass (GOTCHAS.md).
- **Token cost** surprises: the cost line, the scaled per-shot budget, the Assistant's caps.
- **Object store reach**: code_service has its own S3 identity limited to `u/*/code/*` (per owner is not possible
  with a static identity, as for the runners), so a hole in the service reaches other users' code folders, not their
  takes; the service checks the owner prefix itself, and no script or browser can read its keys.

## Open points

All 16 answered by the owner on 2026-12-06: see Decided by the owner.

## Calls (mine, 2026-12-06, from the review and the owner's answers; the owner may overturn any)

- **Files over NATS capped at 256 KB**, not chunked: `code.ws.*` is core NATS request/reply (RPC, not JetStream) under
  the 1 MB `max_payload`; larger files are made by scripts in the workspace or fetched by key, never sent in a
  message (point 4).
- **Code hidden from Create until phase 3** by a studio filter on the `code` family, not by registering the pack
  only in fake mode: phase 2's Assistant and helm mcp shots need the real pack on the Mac.
- **Scripts in bubblewrap, one job user per slot** (point 16): no network namespace for scripts and browsers, so they
  reach neither NATS nor the store; a sibling `code-exec` container with no network if OrbStack refuses user namespaces
  (it does: phase 0 picked `code-exec`, see Calls made while building). No package index at all (the owner allowed "a
  pinned, allowlisted index only" as an option; none is simpler and closes a door).
- **Tool set**: Python with numpy, pandas, pillow, shapely, scipy, fonttools; Node with esbuild; ffmpeg. Others by an
  image change.
- **Chunks of 30 s**, joined by stream copy; Retry renders only missing chunks (as row 7's exports).
- **Long shots written in segments of at most 60 s** with `timeline.json`; calls capped at 40 per segment.
- **The cost line shows the render time in place of the total once the render is over 10 min** (`render ≈ 1 h 35 min ·
  600k tokens`: the long form did not fit the key); short shots keep `≈ 3 min · 90k tokens`.
- **Sizes**: 3840×2160 and its portrait 2160×3840 added; no square 4K.
- **The `code` env** has its own uv project (`envs/code`, Playwright only), not a torch-venv extra: light, and the
  Mac app bundles it as a third venv.
- **Video inputs** stay store keys (not copied into the bundle); frames are cut where they are drawn.
- **Phase 7 (VM fallback) removed**; NVIDIA renumbered 7.
- **Waiting after a Fix** shows on the Fixing chip ("Fixing 1/3 · waiting"), not back on Preview: the run strip's
  phases never go back within an attempt.
- **"Held"** reuses the dispatcher's paused-batch state (no new status), so a held code run is `queued`, has no
  position and counts against `MaxOpenRuns`.
- **Render workers are the host's**: the Workers chip left Create's Advanced.
- **Pins**: Playwright for Python 1.64.1, the same as web's `@playwright/test`, so Chromium build 1248 (and its
  headless shell) serves both; three.js 0.187.0; `python:3.14.10-slim-trixie`; the tool set's pins
  ([14-dependencies.md](14-dependencies.md) owns them).

## Calls made while building (2026-12-06 night)

The owner asleep ("i am going to sleep now you continue take best decisions"); each call is mine and may be
overturned. Details and numbers in [code-shots-poc.md](../research/code-shots-poc.md).

- **Phase 0**: the render binary is Playwright's `chromium-headless-shell` 1248 with `--use-angle=metal` (Metal works
  in it; a third of new headless's memory).
- **Workers 8 for 2D, 6 for 3D** on the owner's Mac (was 6 and 2, point 7): measured; more add ≤ 7 %.
- **Encoder**: libx264 `veryfast`, CRF 16, `-threads 2` per chunk (x264's own threads tripled the memory at 4K for
  less speed; `medium` −20 % fps for −7 % size; VideoToolbox has no CRF and made 2.4× the size).
- **Capture**: JPEG q 90 page screenshots (PNG 4× slower; canvas capture +10–20 % but misses DOM text: backlog idea).
- **Chunk length** `clamp(length ÷ workers, 2 s, 30 s)`, so short shots use every worker; chunk cap 60 s + 4 × its
  planned time.
- **Memory and time formulas** replaced with the measured ones (Render runner, above).
- **No `sandbox-exec` on the Mac**: it cannot nest with Chromium's own sandbox (the renderer crashes); Chromium's
  sandbox stays (`chromium_sandbox=True`), and every escape path has two other locks. The WebRTC flag is
  `--webrtc-ip-handling-policy` (the planned `--force-…` one let a STUN to a public IP out); `--proxy-bypass-list=
  <-loopback>` added.
- **`code-exec` sibling container, not bubblewrap** (the plan's fallback): OrbStack's default seccomp refuses user
  namespaces; relaxing it on the container with the secrets was rejected. bubblewrap leaves the tool set.
- **Goldens**: 2D canvas frames match within the tolerance, not by hash, across chunk layouts (anti-aliasing moves 1
  of 255 on a few pixels on a cold page); 3D on Metal and the encoded chunks are exact.

- **Phase 1 (render path, API 1.136), built 2026-12-06 night:**
  - **WebRTC flags: both.** In the headless shell only `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`
    stops a STUN (a local STUN got 6 UDP packets out with the plain switch; none with the force one), the other way
    round from phase 0's Chrome for Testing. The runner passes both; the escape test checks the flags with the route
    rules taken away and with the RTC script taken away.
  - **Bundle keys under `u/<owner_id>/code/`**, not just the owner's prefix (an owner's upload is never a bundle);
    a `bundle` wired from another node is refused like a typed one (`bundle: set by studio`).
  - **Resume by an index in the store**: `chunks/index.json` (the layout's fingerprint: bundle hash, helm.json, chunk
    sizes, encoder) and each chunk's SHA-256; a later attempt of the run keeps the chunks whose stored bytes still
    match, draws the rest. A user's Retry of a failed code run is phase 2's (studio's retry path); today a lost
    lease's attempt 2 resumes.
  - **Determinism, corrected**: decoded frames are byte-identical only within one chunk layout (each chunk is its own
    x264 stream, so another layout codes a frame differently); across layouts they match within the tolerance (MAD <
    1.0). Phase 0's "same hashes at every layout" were the captured JPEGs. The goldens say so.
  - **3D goldens on raw WebGL2**, not three.js: three.js ships with the workspace in phase 2; vendoring it into the
    runner's tests for one page was not worth 1 MB.
  - **Music as rows of at most one audio take**: a `media` param is always required in a run, so an optional music
    take is a rows param (`music: [{audio}]`).
  - **Long clips stay on disk**: a Video value may name a file (`path`); the output node streams it to the store in
    parts (no md5 etag: studio hashes it when first used) and the graph never caches it; the run's folder
    (`<runner cache>/code-runs/<run_id>`) goes at the next render.
  - **Video inputs refused for now** (`video inputs come in a later version`): cutting their frames is phase 2's.
  - **Run.code, Take.code, RunPlan.code and the `cmd/evt.code.*` messages stay in phase 2**, as the phase table says
    (the build note listed some under phase 1; the plan wins).
  - **Workers are host settings** `RUNNER_CODE_WORKERS_2D` (8) and `RUNNER_CODE_WORKERS_3D` (6), lowered until the
    memory plan fits the run's `budget_gb`; the JS heap capped at 4 GB a browser; the memory watch sums the RSS of the
    runner's child processes against the plan + 50 %.
  - **An option name is never a ref value's field** (`take_id`, `key`, `url`, `in`, `out`, `start`, `end`,
    `voice_id`, `lora_id`, `crop`, `item_id`), so a malformed take, range or voice is never read as options.
  - **The code lane is phase 2's first item, not an owner question.** The owner already decided point 6 (code renders
    "beside the native env, the memory gate deciding"), so it is unbuilt work: the dispatcher's rule "one run at a
    time per host, across envs" (contracts/README.md, The dispatcher) is still unchanged, so today a code render waits
    for H3 and H3 waits for it. Phase 2 builds it first: a code lane with its own reservation in the memory gate
    (studio's dispatcher, the reference `simulate`, the dispatch fixtures).

- **Review of phases 0–1, fixed (2026-12-06 night):**
  - **Memory watched from launch.** The watch is a task beside the workers: past the plan + 50 % it fails the run
    (`Too much memory: over <n> GB`) and the workers are cancelled, each closing its browser, during the READY wait and
    inside a long `render(t)` too (it was read once per frame). Test: a page growing ArrayBuffers (outside the JS heap
    flag) before READY is stopped in seconds; a normal page stays under the same limit.
  - **Bit-rate cap and free disk.** Each chunk's x264 is capped at 0.16 bits per pixel per frame (`-maxrate`, 2 s
    `-bufsize`; about 5× a planned chunk: 80 Mbit/s at 4K60, so a noise page writes at most ~12 GB for 20 min, not
    100+); before each chunk the disk must hold every worker's chunk at that cap, before the join the chunks' bytes,
    before the music the clip, each plus 1 GB (`Disk full: …`). The encoder's fingerprint moved to v2 (chunks of a
    v1 attempt are drawn again).
  - **Chunks deleted once joined.** After the join (and the music), the stored `chunks/*.mp4` and `index.json` are
    deleted, best effort (a store key that may not delete, a remote host's, leaves them and logs it). A run that
    fails for good still leaves its chunks: phase 2's studio sweeps `u/<owner>/code/<run_id>/` when a code run is
    deleted (with Run.code). Picked over deleting only on run delete: a finished take needs no second copy.
  - **Code kinds out of the Workflows palette** (`GET …/nodes`), like the workflow list, until phase 3.
  - **Chunk stores and progress under one lock**, so index writes never land out of order and progress never reads
    the chunk list while a worker adds to it.
  - **Stop and the stall watchdog during setup**: the browser fetch and the READY wait are a second at a time, each
    a cancel point. A broken zip entry (bad CRC, unknown method, encrypted) is `Bundle broken: <reason>`.
  - **Chunks split evenly** (97 frames on 2 workers: 48 + 49, not 48 + 48 + 1).
  - **Tests added**: every launch flag taken away (the route rules and the RTC script hold), the projector dropping
    a foreign chunk key, a real-browser resume drawing only the missing chunk.
  - **API 1.136 amended in place** (not 1.137): it is unreleased and only on this branch.
  - **Ops for the owner (prod)**: the prod stack mounts this checkout's `deploy/nats`, which now names
    `runner_mac_code`; `deploy/secrets-prod/` has no `nats_runner_mac_code_password` yet, so a prod NATS restart
    outside `make prod` fails until `make prod-secrets` (or `make prod`) runs. Not run unattended.

- **Phase 2 part A (API 1.137), built 2026-12-06 night:**
  - **The code lane: two lanes per host**, env `code` and every other env, one run at a time each (contracts/README.md,
    The code lane). The other lane's running run reserves its **planned peak** (P), not the `budget_gb` it was
    released with: that is the whole budget less the other envs, so nothing could ever run beside it. Ceiling: a
    model run larger than its plan is planned at B, so nothing runs beside it.
  - **A run that does not fit beside waits without the 120 s clock** (`busy`, nothing asked): unloads cannot free
    the other lane's run, so the clock would only fail it. When both lanes are free, the lane whose pick is first in
    the round-robin goes first, so neither lane starves a run waiting for the other.
  - **A code run is planned at its node's `peak_gb`** (the pack's formula, 8 workers): it has no `<family>/model`
    node, so it was P = B before (the whole budget).
  - **`cmd.code.go` added** to the messages: Render or Fix after the stills has to reach pipelines, and the plan's
    list (write, stop) had no message for it.
  - **The tools catalog entries (`code_styles`, `make_code_shot`, `code_shot_go`) move to part B**, with their studio
    and helm mcp handlers: the catalog drives registration (helm mcp refuses to start on a catalog tool with no
    handler; the Assistant would offer tools whose routes answer 404 until studio serves them).
  - **A style's options are an ordered list of ParamSchema** (each with its `name`), not a map: the registry's
    ParamSchema needs a name, and the list order is the chip order. A run names its style `<pack>/<name>@<version>`.
  - **code-exec's agent is root with five capabilities** (SETUID, SETGID, CHOWN, FOWNER, KILL) and the group `code`;
    a job folder is `jobN:code` 2770, so code_service reads and writes it through the group and the agent never needs
    DAC_OVERRIDE. Before each look (disk, changes, cleanup) the agent takes each folder back top-down (lchown, chmod),
    so a job closing its own folders hides nothing. Drop removes the same way.
  - **code_service never follows a link**: every path is walked from an open folder with O_NOFOLLOW; a write unlinks
    what was there and makes a new file (a job's link or closed file is replaced, never written through); links are
    refused at pack and at read. The sandbox tests prove a link to code's own secret is never read or packed.
  - **A job's limits are a command chain, not preexec_fn** (`prlimit … taskset … setpriv … sh -c 'umask 007'`): the
    agent has threads. Jobs get `TMPDIR` in their own folder and `OMP_NUM_THREADS` / `OPENBLAS_NUM_THREADS` = their
    cores (numpy started a thread per host CPU and hit the process cap).
  - **code-exec runs with `init: true`**: orphans became zombies of the agent (PID 1), and a zombie still counts
    against the job user's 128 processes. The stills browser gets 400 (Chromium's threads count as processes); the
    container's `pids_limit` is 2048, not 1024 (8 jobs × 128 for scripts, plus a browser).
  - **Health**: code touches `/tmp/healthy` while NATS is connected; the agent touches `/work/.healthy` (root's, so no
    job can fake it). Docker's health check cannot reach the agent's 0700 socket folder (no DAC_OVERRIDE).
  - **The `check` op's cold test** draws the times forward then back in one warm page and compares PNG hashes; the
    reading-time check samples `TEXTS(t)` at most 2000 times (a 20 min shot every 0.6 s).
  - **Video inputs are fetched but their frames are not cut yet**: cutting them (workspace and runner) is part B,
    with the rest of video inputs.
  - **No helper lib yet**: three.js is copied into 3D workspaces; Cutline's starter carries its own few helpers.
  - **Cutline's type is Inter** (OFL, variable 100-900, drawn condensed), a copy of the one already on this Mac, in
    place of the guide's Big Shoulders, Bebas Neue and Archivo Narrow: fetching those was a download the night's rules
    did not allow. The guide says Inter; swapping fonts later is a pack version.
  - **Studio reads code-styles packs from the built-in `plugins/` only**; one in `~/.helm/plugins` is listed broken
    ("come in a later version") until phase 5. The built-in pack is on from its first scan and an admin's off holds;
    it is left out of `GET …/admin/plugins` until phase 5 adds its rows (PUT still turns it on or off).
  - **Left for part B**: `GET /v1/studio/code/styles` (thumbs need a served path), the release compose for the Mac app
    (its setup makes the NATS and S3 identities), the CMD/EVT stream subjects for `cmd.code.>` and `evt.code.>`, and
    the tools catalog entries with their handlers.

- **Phase 2 part B (API 1.137 amended in place: unreleased, this branch only), built 2026-12-06:**
  - **A code shot is made by `POST /v1/studio/code/shots`** (CodeShot: style, prompt, options, texts, inputs, size,
    fps, length, Stills first, Writer, seed, session, plan), not by new RunRequest fields: one place picks the
    workflow (`code-shot`, the fake `echo-code` only where none is published), the session (asked, newest, else a new
    one), the writer, the inputs' copies and the hold; Create (phase 3) and Edit (phase 4) use the same route. A run of
    `code-shot` by `POST …/sessions/{id}/runs` is 422 `Make a code shot with POST /v1/studio/code/shots` (`echo-code`
    still renders at once: phase 1's tests).
  - **`cmd.code.write` carries `settings`** (the Assistant's settings shape: source = the writer, its provider's
    snapshot, the owner's daily limits, sees, window): pipelines has no other way to reach a provider.
  - **The writer is pipelines' own loop** (`code_writer.py`, one task per run, not LangGraph). The write's message
    stays unacked while its shot runs (in_progress every 20 s), so a restart redelivers it and the agent starts over
    in the same workspace; `seq` is a millisecond clock, so a restarted agent's steps order after the old ones, and
    studio applies a step only when its seq is above the last. One consumer (`pipelines-code`) for write, go and stop,
    1000 pending (a write stays pending while it waits at its stills).
  - **Caps**: 40 tool calls per conversation, one conversation per segment (over the cap the conversation ends and
    the shot goes on: not a failure); every writer call is counted in the Assistant's spend first (key
    `code:<run>:<n>`), so the day's caps cover code shots (tagged by the key, no new column). A writer whose first
    answer calls no tool fails the shot: `Writer can't use tools: pick another model`.
  - **The preview is the loop's own**: after writing (and each fix) it checks the page and draws 6 stills over the
    length. A writer that sees gets them small (JPEG, long side 768 px, Chromium's scaled capture): `req.code.ws`
    stills gained `previews`.
  - **A wait at the stills over 45 min parks**: the page is packed and the workspace dropped (its idle drop is at
    60 min); Render sends the parked bundle, Fix reopens the workspace from it. With every workspace busy (8 slots),
    open waits up to 30 min, then `Every workspace is busy: try again later`.
  - **`cmd.code.go`'s Nats-Msg-Id gains the waiting step's seq** (`<run>:go:<round>:<seq>`): a wait after a pipelines
    restart is answered anew, never deduped away.
  - **NATS `code` user's reply window 2 min → 11 min**: a `run` op answers after up to 610 s; part A's 2 min would
    have refused its reply.
  - **One stop path**: studio's `finish` sends `cmd.code.stop` for any held code run that ends (Stop, no host left,
    the writer's own failure), so no writer runs on for a run that ended.
  - **Retry is `POST …/runs/{id}/code {action: retry}`** (CodeGo gained `retry`; 409 `Not a failed render`): a code
    shot that failed while it rendered goes back in line as its next attempt, the only move from a terminal status
    back to queued; the runner's chunk index keeps what it stored. Create has no Retry route of its own to reuse.
  - **Delete sweeps the run's code folder** (inputs, stills, chunks) after commit, keeping `bundle.zip` and
    `manifest.json` while a take of the run is in the gallery (Download code, Edit).
  - **Take.code is read from its run** (a subquery in the gallery's take columns), no new column on takes.
  - **Style thumbs are put in the store** on the first `GET …/code/styles`, at
    `plugins/code-styles/<pack>/<name>-<hash16>.webp`, and files_service serves that pattern as it serves the starter
    look thumbnails.
  - **Video inputs**: the workspace cuts a frame when the page asks for `inputs/<name>/<n>.jpg` (ffmpeg at the shot's
    fps, as the job's user); the runner cuts every frame up front at the shot's fps, at most the shot's width, after a
    free-disk check (ponytail: the manifest's `needs` is not read; per chunk if a long 4K input fills disks). The
    manifest lists a video with its store `key`; the bundle never holds the video.
  - **Fixed from phase 1**: the runner wrote `helm.json` inputs as a list; the workspace writes and Cutline reads a map
    of name → path (`inputs.logo`), so the render now writes the map too.
  - **make_code_shot uses the `magic_run` card** (as Upscale; there is no `run` card): asked when Ask is on or the
    shot's minutes pass the ask rule's limit. `code_shot_go` has no card. helm mcp's `wait_run` returns at the
    stills (`waiting: true`).
  - **No `code-shots` skill yet**: the code pack's model card (assistant.md) tells the Assistant when and how; a skill
    only if the card proves too short.
  - **Stills first default**: the style's `stills_first`, else on for 3D; on for shots over 20 s either way.
  - **The phase chips' `step`/`of` = the round, at least 1, of 3**: RunProgress's step starts at 1, so a write or a
    first preview (round 0) shows 1/3; the words carry the round ("Fixing 2/3 · waiting").
  - **Test tooling**: the fake OpenAI server's scripted answers take `when` (taken only by a request whose messages
    hold that text), so the Assistant and its writer share one model in a test without racing.
  - **Left after part B**: the release compose for the Mac app (its setup makes the `code` NATS and S3 identities);
    the full `make test` at the end of phase 2; remote GPU hosts' runner S3 policy has no put under `u/*/code/*`
    (code renders are the Mac's only, today).
- **Review of phase 2, fixed (2026-12-06 night):**
  - **The agent walks a job's folder by handle, never by path** (the blocker: a script swapping a folder for a link
    to /work made the root walk chown /work and every folder in it, other users' included). Each folder is opened
    from its parent with `O_PATH|O_NOFOLLOW|O_DIRECTORY`, its owner and mode fixed through `/proc/self/fd/N`, then
    listed; files are chowned with `follow_symlinks=False`, and only those already the job's or code's. The walk
    during a run stays (it also chmods, so a folder the job closed still counts against the disk cap): by handle it
    can no longer reach outside. Folders nested past 64 levels count as over the disk cap. `remove` goes down by
    handle and back up by `..` (checked against the inode it came from), so any depth needs two handles; it runs
    only after the job's processes are gone. A sandbox test races swaps against the walk (the old agent failed it).
  - **The watch never orphans a script**: the kill is in a `finally`, entries gone mid-walk are skipped, and every
    script starts only after its job user's processes are gone.
  - **A kill that leaves processes raises** (after ~2 s): the drop leaves the folder, and `open` skips that slot
    (logged) until its processes die and it can be emptied; the idle sweep logs it and goes on.
  - **OOM order**: every job runs under `choom -n 1000`, the OOM killer's first pick. The agent cannot lower its own
    score (no CAP_SYS_RESOURCE), and a job could set its own back to 0, but then the biggest process is still a job.
    The work tmpfs is 4 GB, half of code-exec's 8 GB: files a kill cannot free never starve the agent. Not slots ×
    (memory + disk) ≤ the limit (24 GB): the caps stay as the contract says, and RSS past what is left is the OOM
    killer's, a job first.
  - **code-net reaches only the store's S3 port**: SeaweedFS left code-net; `code-s3` (the code image running
    `s3_proxy.py`, a TCP forwarder, no secrets) sits on both networks and forwards :8333 only. Not loopback binds
    for master, volume and filer: storage-setup and the S3 gateway reach them by the container's name. A contract test
    checks from the code container that 8888, 9333 and 8080 are unreachable and S3 answers.
  - **A restart's spend**: the writer reads the run's earlier `assistant_spend` rows first (`code:<run>:` keys): its
    keys go on after the highest, so the day's caps check them, and their tokens count against the shot's budget
    (shown as input tokens: the table keeps one total per call).
  - **A wait survives a restart**: the page is packed when the shot begins to wait (render sends that bundle, so the
    render path packs once as before; a fix round packs once more), and the wait is kept in pipelines'
    `code_waits` (round, stills, bundle). A redelivered write resumes there (no writing again); a fix reopens the
    workspace, or the page from its bundle when code-exec restarted too. A go that comes before the resumed wait goes
    back (nak, 5 s) while its round matches the kept wait, for at most 10 min. A restart during a fix round resumes
    the wait before it (the fix note is lost; the user asks again). Parking now only drops the workspace.
  - **Nits**: the delete sweep keeps `in/` with the bundle (a kept manifest names its video inputs by key); bundle
    keys must be clean (`path.Clean(key) == key`) as well as under the run's folder; `evt.code.done` appends its own
    progress (Rendering), so watchers see the render begin (the dispatcher already passes every 0.5 s: no wake
    added); inputs copied for a run whose transaction rolls back are deleted; the meta file is written whole, then
    renamed; `files.TEXT` removed; code.yml's comments fixed.
  - **Left**: /tmp (64 MB) and /dev/shm stay shared by every job, outside the disk cap (a job filling them fails the
    others' temp files or stills until its folder is dropped; TMPDIR is the job's own folder, so most tools never
    use /tmp); a retry end to end on the fake runner (builder B's list).

- **Phase 3 (Create), built 2026-12-06 night** (web `components/create/code.tsx`, `lib/code.ts`; API 1.137 amended in
  place, unreleased):
  - **Listed as a template only.** `GET /v1/studio/workflows` lists the code template (Video › Code); a user's copy of
    one is not listed. Its kinds stay out of the `GET …/nodes` palette and it stays out of "Use in…": a graph holding
    `code/render` can never run (only studio fills `bundle`), so the palette would only offer a dead node.
  - **Never the default.** "Code" sorts first by title, so Create opens on the first other workflow; Pipelines (New
    batch, the pipeline pages) and the Timeline leave code out of their workflow lists (a run of it is 422).
  - **Greyed in the picker** "No render runner" when no host of the workflow's env is up (the hosts list); the key's
    own reason is the plan's `fits` ("No render runner", "Over 20 min"), its full words on the line above the chips.
  - **Options are Inspector tiles** (`set` with its inline editor, as the board draws them), not composer chips; a pick
    applies the option's `sets`; rules are checked in the browser (studio checks again).
  - **Credits as Role and Name fields**, sent as `Role: Name` (Cutline's guide); a line with one field sends it alone.
  - **Stills first is always sent as the toggle shows** (on for 3D and over 20 s until switched), so the screen and the
    shot agree. CodeStyle has no `stills_first`, so a style whose own default is on would show off under 20 s: phase 5
    adds the field if one of its styles needs it (Cutline's is off).
  - **Writer**: admins pick an enabled server or remote model (the providers list is admin only); others see
    Assistant. Seed as Create's seed tile (Random or a number).
  - **The Fix guess is half a round's tokens so far** (writing counts as a round; ponytail: RunPlan has no fix
    figure). The Render key's time is a plan of the run's own size, fps and length.
  - **While it is written** the stills strip replaces the takes strip when the shot is the session's only item, and
    a still clicked is on the stage (board frames 2-3); at the wait the change row replaces the composer (frame 3).
    `Run.code` is read again on each progress event before the render (no event carries it).
  - **Made with's Code button** (download the bundle) came with frame 4; the take menu rows are phase 4's.
  - **Retry** on a code run is offered only for a failed render (`POST …/code {action: retry}`); one that failed
    while written is made again.
  - **No Graph view for Code**, and the Assistant's Create `generate` action says "use make_code_shot".
  - **The design-system artifact is not republished unattended**: docs/design-system (CodeShot README) has the build.
  - **The Inspector keeps Text with Made with and scrolls in itself** (board frame 4 leaves Text out to fit): the next
    shot's title and credits stay editable while a take is shown. A code shot's stage is at least 300 px (not Create's
    400), so its strips and composer fit 900 px.
  - **Made with's style title** comes from the styles that are on: studio's Take.code has no `title` yet (a phase 2
    gap, the contract's optional field); the pack's name otherwise.
  - **Browser check**: `web_service/e2e/code-shots.spec.ts` on helmstudio-test (fake writer, echo-code), run with
    `PLAYWRIGHT_BROWSERS_PATH=~/.cache/helmstudio-runner/playwright` (the runner's Chromium 1248 headless shell; web's
    own cache was empty and no download was allowed).

- **Phase 4 (Edit), built 2026-12-06 night** (API 1.137 amended in place, unreleased; studio `api/studio/code_edit.go`,
  web `components/take/code-edit.tsx`):
  - **Edit answers the held Run, as `POST …/code/shots` does** (202 Run; 200 RunPlan with `plan`), not `{run_id}`:
    one shape for both makers, and Create, the Assistant and helm mcp already read a Run.
  - **A re-render goes through the workspace, not straight to the runner**: it opens the take's bundle with the new
    `helm.json` and packs it again under the new run's folder (pipelines' re-render path from phase 2). The runner
    takes texts from the manifest only, and a new run owning its own bundle survives the old run's sweep. So
    `cmd.code.write` has no `writer` or `settings` on a re-render (the schema says so: `edit` without `change`), and
    needs no Assistant set up; `Run.code.writer` and `Take.code.writer` are null, tokens 0, Stills first off, the
    plan's write time 15 s.
  - **A re-render keeps the bundle's own style version**; when that pack version is gone, code_service reads the
    options schema, 2D or 3D and draw time from the bundle's manifest (the bundle carries its own files). An edit with
    a change uses the style that is on now (its guide), else 422 `Style is off: Plugins`; options the style no longer
    has are dropped from it.
  - **Inputs are copied by key from the earlier run's `in/`** (a video's manifest key), not from the input takes:
    an input take deleted since does not matter; an input object gone is 422 `inputs: <name> is gone: make it again`.
  - **The writer's brief needs the shot's prompt**, which was never kept: `Run.code` now keeps the prompt and the
    style's title (`Take.code.title`, phase 3's gap) for shots made from now on.
  - **An edit's take is a version of the take**: its first parent, the same stack, the same title (studio's
    projector, from `Run.code.edit_of`).
  - **An edit with a change of a long shot is one conversation**, not one per segment (the parts are written already;
    a 20 min shot's edit would have been 20 conversations). Amended in the review fixes below: a part the page lacks
    (the shot made longer) is written after it, one conversation each.
  - **Fix after a failed shot is `POST …/runs/{id}/code {action: fix}`** on a shot that failed while written and kept
    its page (`Run.code.kept`): a new shot from that page with the note as its change (202: the new run). Only
    `Token budget spent` packs the page (the writer packs what it has before it fails); a second Fix answers the same
    new shot (`Run.code.fixed_by`).
  - **The take menu rows are `takeActions`' (the shared take dialogs, plan 56)**, so Create, the Gallery and the
    Timeline get them at once; a take is a code take by `Take.code`, else its workflow (`code-shot`, the test stack's
    `echo-code`): a Timeline take carries only that. Not greyed "Style is off": the menu has no styles list; the
    dialog says it on its key when a change is typed.
  - **The dialog's sizes and frame rates are all six and all four** as choice chips (the board drew three of each);
    with the length chip they take two lines and the dialog still fits 1440 × 900. Credits scroll at 160 px.
  - **After Edit from another screen Create opens in the take's session**, where the shot is watched; from Create it
    stays.
  - **The Fix row takes the composer's place** while the failed shot is shown (as the wait at the stills does): over
    the composer the Generate key fell below 900 px.
  - **The Edit key's cost is the style's whole-shot estimate**, a ceiling for an edit (RunPlan has no edit figure).
  - ~~**The stage still says "This run stopped with an error."** for a code shot's failure~~: fixed in the review
    fixes below (frame 7).
  - **The fake render fails a chunk once from a file** (`/tmp/echo-code-fail/<run_id>` in the fake runner), so the
    contract test can fail a code shot's render, then retry it and see only the missing chunk drawn.
  - **The design-system artifact is not republished unattended**; docs/design-system has the build. The
    ContextMenus board gained a link frame (25) to CodeShots frames 4 and 5.

- **Phases 3–4 review and the code_service security check, fixed 2026-12-06 night** (UI review of 1e043319 and
  86f414cc; the sandbox attacked in a throwaway project):
  - **Frame 7 (failures) is built with these fixes** (it belonged to no phase): a code shot's error card shows the
    run's error as is as its title ("Token budget spent", "Page error: …", "render: Chunk 2 failed: …"), no generic
    sentence and no Show details. **Fix stays on "Token budget spent" only**: the board also offers Fix on a page
    error, but only a spent budget packs the page today; a page error's Fix needs the writer to pack on that failure
    too, left for phase 5 (logged, not built).
  - **A Fix of a failed Edit joins the take's stack** (`fixFailed` passes the Edit's `edit_of`); the Fix's answer is
    placed before it is sent (host and position as a read has them).
  - **An Edit with a change sends the options of the style on now** (the dialog switches its option tiles to them as
    soon as a change is typed); studio keeps dropping only the take's options the style lost and still refuses an
    option a client names that the style does not have (422: an API caller learns its name is wrong). The contract's
    wording says so (CodeEdit.options, README Edit).
  - **The Edit dialog says why when the styles list fails** (it hung on "Loading…").
  - **Create's take menu puts the code rows after Star** (frame 4): `codeActions` apart from `takeActions` (other
    screens keep them after the take's own rows).
  - **Made with's Writer is the model id; "—" for a re-render.** Frame 4 says "Assistant's model": a take does not
    record whether its writer was the Assistant's default (CodeShot.writer absent), and the model's name says more.
    The owner may overturn.
  - **list_workflows tells a client a code shot is make_code_shot** (its tool description, the Assistant's and helm
    mcp's), so an outside mcp client does not hit 422 `bundle: set by studio` on run_workflow.
  - **The test_assistant flake** (4 failures once after test_code_writer): not reproduced. test_code_writer then
    test_assistant in one process, in that order (`make test J=1 T=…`): 20 passed. Neither candidate holds:
    test_assistant's module fixture sets its own provider and turns the Assistant on before its tests (the writer
    fixture's teardown is undone), and every run makes new users (today's busiest on the test stack: 977k of the
    20M daily tokens), so the budget tests' 400k cannot reach the cap. Left as a one-off; the next full run repeats it.
  - **Left for the owner** (the board is the spec): the Inspector keeps Text with Made with (frame 4 drops it), and
    the Edit dialog has six sizes and four frame rates (the board drew three of each). Both stay as built until the
    owner says.
  - **The design-system artifact is not republished unattended** (it changes a shared page); docs/design-system has
    the build (CodeShot: frame 7's card, the menu order, the Writer row). Open item: republish once the owner OKs it.
  - **Sandbox: a FIFO never holds up code_service.** Files are opened with `O_NONBLOCK`, checked as plain files on
    the open handle before a byte is read, and every read runs in a thread (read, the stills); pack refuses a FIFO
    swapped in mid-walk.
  - **Sandbox: nothing a job leaves outside its folder survives its slot.** code-exec gets `shm_size: 64m` and
    `kernel.shm_rmid_forced=1`; when a slot is freed (drop, and before an open reuses it) the agent removes the job
    user's files and folders in /tmp and /dev/shm and runs `ipcrm -a` as that user (message queues, semaphores).
    Top-level entries only: a file one job put in another's world-writable /tmp folder goes with that folder's owner.
  - **Sandbox: a file cap and a disk kill that frees the space.** Per job 20000 files and folders (`CODE_FILES`,
    counted as the walk reads them) and 512 MB (`CODE_DISK_MB`: the 4 GB volume over 8 slots; was 1 GB, so 8 jobs
    could ask for twice the volume); the work volume gets `nr_inodes=200k`. Over either cap the script is killed and
    what it wrote since it started (files newer than a mark the agent stamps in the slot's folder) is removed, so
    every other job has the space back at once; if that is not enough (a backdated file, folders too deep) the folder
    is emptied. A listing stops at 20000 entries. The check stays every 2 s: a fast script can still fill the volume
    for those 2 s, then it is freed. **Ops**: an existing `code-work` volume keeps the options it was made with
    (compose asks, a non-interactive `make up` keeps it): stop code and code-exec and remove the volume to take
    `nr_inodes` (it is memory only, nothing is lost).
  - **Sandbox: the memory cap counts RSS only** (memfds and shared memory are not a process's RSS); one cgroup per
    job would count them. Left as the cap's stated limit (code.yml, README); /dev/shm is now 64 MB.
  - **Sandbox nits**: no job may bind a port under 1024 (`net.ipv4.ip_unprivileged_port_start=1024`: the page's
    dead proxy 127.0.0.1:9 stays dead); `pids_limit` 4096 (8 slots × 400 for the stills browser); NATS monitoring
    listens on 127.0.0.1 only (health check unchanged, now `127.0.0.1:8222`). Not done: /proc shows other jobs'
    command lines (hidepid needs a /proc mount option compose cannot set), and a job may widen its own 2-core
    affinity (`cpus: 4` still bounds the container); both need a per-job namespace or cgroup.

- **Phase 5 (style packs, the other four styles), built 2026-12-06 night** (API 1.137 amended in place, unreleased):
  - **The workspace reads packs of yours itself**: code_service mounts `~/.helm/plugins` read-only at `/helm-plugins`
    as studio does and reads a folder or a `.zip` (only its style's `styles/<name>/` entries copied, a link refused,
    the pack limits held), built-in packs first, a folder before its `.zip` (studio's order). Picked over studio
    sending the files (the 1 MB NATS cap) or a volume shared by the two services.
  - **A pack of yours with a built-in's name and version is not used** (the built-in row says `Your copy has the
    built-in's version 1.0.0; give it a new one; using built in`): a style is named `<pack>/<name>@<version>`, so the
    workspace could not tell the two apart. A new version replaces the built-in as any plugin of yours does.
  - **Zip limits by the zip's own kind**: a `.zip` whose `plugin.json` says `code-styles` may hold 25 MB, 400 entries
    and 60 MB unpacked, with its folders; every other kind keeps 5 MB, 64 entries, 2 MB and flat. Over 25 MB is
    refused before it is read (`it is over 25 MB`).
  - **The Plugins page keeps its columns**: the mock's Styles column would drop May do from every other kind's row;
    a pack's May do cell says "5 styles" instead. The row has **Enable** / **Disable** (as the board) and **Remove**
    only for yours: a built-in pack removed comes back on at the next scan. Its menu: Enable or Disable, Remove… for
    yours. The aside: Version, Author, Licence, Folder, then Styles (thumb, title, 2D or 3D). A broken pack reads as
    every broken plugin (faded, "Can't be read", the reason in the cell), not the board's "Over 25 MB" status.
  - **Fixed on the way**: the admin list set a pack's On/Off on a copy, so a pack that was on read Off.
  - **Fonts are OFL fonts already on the Mac** (`/Library/Fonts`; no download), in place of the research's picks that
    are not there: Brushtale Yuji Boku (title, Latin and kanji; 8.4 MB, in every Brushtale bundle) and Cormorant
    Garamond Italic (narration) for Zhi Mang Xing and Spectral; Hand Crank Cinzel Decorative Bold and Libre Caslon
    Text Italic for Limelight and Poiret One; Foldstage Fredoka SemiBold and Nunito Bold for Grandstander and Nunito;
    Tabletop Barlow Condensed Bold. TTF, not WOFF2 (brotli is not in the tool set); each `fonts/OFL.txt` names them.
  - **Options as designed**: Hand Crank gained **Mood** (Comedy, Drama, Chase) whose `sets` give Crank and Tint;
    Tabletop's Hero is an enum of four colours (style options are enum, int, float or bool); Brushtale's title option
    is `layout` (its text is `title`). One rule each: Brushtale `dry_brush > 0.8 && ink < 0.4`, Hand Crank `crank < 18
    && mood == 'Chase'`, Foldstage `spreads > 2 && focus > 0.8`, Tabletop `lift_off == true && strip < 10`; `sets` on
    Brushtale's Pace, Hand Crank's Mood, Foldstage's Scheme (Lantern → Late) and Tabletop's Place.
  - **A starter's defaults are its manifest's**: `helm.json` carries only the options picked, so each page falls back
    to the same values plugin.json declares.
  - **3D starters use three.js core only** (an addon imports a bare `three`, which a bundle cannot resolve): depth of
    field (Foldstage) and the tilt-shift lens with the grade (Tabletop) are their own post passes; three 0.187 has no
    PCFSoftShadowMap, so PCF with a radius.
  - **three.js in 3D workspaces, a phase 2 gap fixed**: three 0.187.0 ships no `three.module.min.js` and the service
    image had no `/opt/tools`, so any 3D open would have failed. The image build bundles three's core into one module
    (esbuild, its licence comment kept) at `/app/three/three.module.min.js`; a 3D bundle's `lib/three.module.min.js`
    is that file.
  - **The runner's style goldens vendor that file** (`tests/code/lib/three.module.min.js`, 731 KB): two real 3D styles
    now need it (phase 1's call kept it out for one test page).
  - **Hand Crank's print look is Canvas 2D**, not a WebGL2 pass: grain tiles, pulse, specks, scratches and the corner
    shade per output frame, then the tint (`color` blend); a few ms a frame.
  - **Brushtale's starter leaves out the wet spread** (the guide lists it; the writer adds it when a shot needs it).
  - **`CodeStyle.stills_first`** (HTTP) carries the manifest's field and Create's Stills first default reads it (as
    studio already did); no built-in style sets it.
  - **Fix on a page error**: the writer packs the page when a shot fails with `Page error: …`, as with `Token budget
    spent`, so `Run.code.kept` offers Fix (Create and the contract unchanged otherwise).
  - **Thumbs are stills of the starters** (480 × 270 WebP) at sample texts.
  - **A broken `.zip` row shows its own kind** (read from its `plugin.json` before the limits refuse it), not Skill.
  - **Tests**: a test pack of yours (`contract_tests/fake_helm/plugins/fake-styles.zip`, one style) and a broken one
    (`bad-styles.zip`, a `..` entry) on the test stack: listed off and broken, turned on, a shot written from the zip
    by the real workspace; a page error's Fix end to end; the runner renders each built-in style against its golden
    (3D twice, exact). **Ops**: `CODE_PLUGINS` is `/plugins:/helm-plugins` (`.env.example`); the dev stack's code
    container picks up the mount and the value at its next `make up` (not restarted tonight).
  - **The design-system artifact is not republished unattended**; docs/design-system has the build (CodeShot: the
    pack row, menu and aside).

- **Phase 6 (sound from our models), built 2026-12-06 night** (API 1.137 amended in place, unreleased):
  - **The sound runs start once the page is packed** (`evt.code.done`), not beside the writer: a local writer model
    never shares the Mac's memory with ACE-Step, and a Stop or a failed write wastes no runs. The shot waits at a new
    held step `sound` (phase chip Sound, "Sound 1/2") until the last ends, then renders. Picked over making the
    sound after the render (a second take and a mux job): one take, the mix in the render (correction 8).
  - **One effect per cue type**, not per cue: the style's `sound.effects` maps a `window.EV` type to an effect's prompt
    (2 s, Stable Audio 3); the render plays it at every cue of that type. A type the style does not name gets
    nothing; each guide now names its types (Cutline `hit`, Brushtale `brush` and `seal`, Hand Crank `card` and
    `cut`, Foldstage `creak` and `snap`, Tabletop `ratchet` and `lights`). The sound lines are ours, written from
    docs/research/code-shot-styles.md.
  - **The cues are read at pack**: the workspace loads the page once more as packed and keeps `window.EV` (inside the
    length, in order, at most 2000) as the manifest's `events`; a re-render packs again, so a new length gets its own
    cues. A page that fails there packs without cues (the writer already checked it).
  - **The mix**: music looped when shorter (phase 1 padded silence; nothing set `music` before), cut and faded when
    longer; ACE-Step makes at most 600 s, so a longer shot loops it; effects at half the music's level, a cue under
    0.12 s after the last of its type skipped, limited to -1 dBFS; all in one ffmpeg graph (no numpy: the fake runner's
    image has none). ponytail: a hard loop, no crossfade at the seam; a branch per cue (at most 2000).
  - **Models**: the music is `ace-step-music` with its workflow's defaults (the 2B turbo), instrumental, the style's
    line, the shot's seed, and the BPM from a style's `bpm_option` (Cutline's Tempo); effects `sa3-sound`; the fake
    host's `echo-music` and `echo-sound` where those are not published (the test stack). A part that can't be made
    or fails is left out with a note (`No music: …`); the shot still renders.
  - **Off by default** (the contract's default): no surprise runs or memory; Create's chip and the Edit dialog's.
  - **A style's own music input is the music** (Cutline's `music`), whatever the chip: it was copied into the bundle
    since phase 2 but never heard. No music run is made then.
  - **The chained runs are normal runs of the session** (their takes in the Gallery), as Draft, then upscale keeps its
    draft; Stop on the shot stops them. Create leaves them and their takes out of its strip and never follows their
    workflow (found in the browser check: the session's newest run was the music, so Create switched to Echo sound). An Edit at the take's length, seed and BPM reuses its music; its effects are
    reused by prompt; only the missing parts run.
  - **Estimate**: `RunPlan.code.sound_s` is 20 s plus the music model's declared seconds per second of music, plus 15
    s an effect (a guess, not measured); the key's total adds it.
  - **Lock order**: a Stop at step sound locks the shot, then its runs; a chained run ending locks itself, then the
    shot. Both at the same instant can deadlock; Postgres ends one (the projector retries, the Stop answers 500 once).
    ponytail: rare; a single lock order needs the projector to lock the shot first.
  - **Plan 59's full `make test`**: 811 passed in the parallel part; in the serial part 7 Assistant tests (test_assistant,
    test_plugins, test_skills) timed out right after it, and the serial part alone then passed whole (105). Logged as
    load flakiness, not this phase's (none of them touches code shots).
  - **No real local check**: ACE-Step's run needs about 24 GB beside the dev runners' resident models on the 64 GB
    Mac, so it was not run unattended (no download was needed). The mix, the cues and the chain are checked with real
    ffmpeg, the real workspace and the fake models.
- **Review of phases 5–6, fixed (2026-12-06 night)** (API 1.137 amended in place, unreleased):
  - **Stop at step sound retries a deadlock once** (40P01) instead of answering 500; the projector's side was already
    redelivered. Picked over cancelling the sound runs after commit (an outbox command): one wrapper on Stop, no new
    message. ponytail: StopBatch and Delete session don't retry (no code shot is a batch run or a hidden one).
  - **The music asked is never shorter than the shot**: its length is rounded up (`ceil`, then the model's grid), so
    a 12.4 s shot asks 13 s and never loops inside the fade. No slack added in the mix.
  - **A music or effect take the render can't read is left out** (logged on the runner), never the shot's failure, so
    Retry works too. The note on the run is not updated from the runner (the plan's note covers parts studio couldn't
    make); the log says which.
  - **Cues only for a shot with effects**: `cues` on cmd.code.write and the `pack` request; without it pack loads the
    page no more. **MAX_CUES 300** mixed (1000 took 68 s on the dev Mac), the manifest still keeps up to 2000.
  - **The graph goes inline** (`-filter_complex`), so a native runner's ffmpeg 6 still mixes; 300 cues is about 14 KB
    of argument, under Windows' 32 K line.
  - **Edit** reads a style's `stills_first` as Create does (one `stillsFirst`), and an Edit that doesn't ask a sound
    drops to what the style still makes (Music when its effects went, Off when its music went) instead of a 422.
  - **Style guides** (Brushtale, Hand Crank, Foldstage, Tabletop): their Sound sections now say only what the style's
    line and effects make, and that the music is made apart from the page (never time a moment to its beat). Cutline
    keeps bars on its Tempo (its BPM is sent).
  - **Security (packs of yours)**: code_service skips a pack folder or zip in `~/.helm/plugins` that is a link (as
    studio's scan does) and refuses a style folder reached through a link; reads plugin.json at most 64 KB (its
    size header checked first, never unpacked whole); copies only the files studio's scan allows (the same pattern)
    from a folder or a zip, and a zip that lies about its sizes is Refused. Picked over sending studio's chosen
    source in the ref (a contract field across three services): with links refused both read the same source.
  - **Your copy of the built-in code-styles at a new version starts off** (its guides reach every user's writer);
    the built-in is on again when yours goes. Skills still inherit on (not this plan's).
  - **A style thumb is read never through a link and at most 2 MB**; a thumb gone since the scan leaves that style
    out of `GET /code/styles` (logged) instead of a 500 for everyone.
  - **The guide can't close its fence**: `>>>` inside a guide is written `> > >` in the writer's system prompt. Left:
    the writer re-reads GUIDE.md from its workspace on resume, and could have rewritten it (its own shot only).
  - **The unzip cache's folder name** uses 16 bytes of the zip's SHA-256 (was 4). Left: the cache is not pruned
    (backlog; a zip of yours is at most 25 MB packed, 60 MB unpacked per version).
  - **Left as nits**: Plugins' Folder shows `~/.helm/plugins/<name>` for a zip of yours (the API doesn't say zip; a
    field for a nit was not worth a contract change); "5 styles" stays under May do (as the board); the
    disclaimer link's `https://` and the zip starter's error text were already there; the effect takes (up to 6) and
    the music still go to the Gallery as session runs (owner check in the morning: hide them as Create does?).
  - **Shared menu board**: the style pack's menu (Enable / Disable, Remove… for yours) added to
    docs/mock/ContextMenus.dc.html frame 12.
  - **Design-system artifact republished** from docs/design-system (it is private to the owner; a new version, the
    earlier ones kept): the CodeShot component and the README's Code shots and Export dialog lines, which it lacked.

- **Style guides loosened (2026-12-06)** (owner: "yes loosen them", after "all the styles are guide for the design
  not the exact template"): every GUIDE.md says it is a design guide; subjects, settings and worlds are defaults the
  prompt can override (Routeworn draws real geography when real places are named, Tabletop any place as a model,
  Blackout colour only if asked, kept noir); look rules give way only where the prompt asks; "Never" became "Avoid
  (look rules)" with the safety lines marked Always (no brands, logos, likeness, invented names, credits or dates,
  copies; Leadlight's faith symbols and real arms, Gougework's hate symbols and gore). The writer's system prompt
  already matched (unchanged).

## Free (alpha.11 row 20, 2026-12-06; owner: "style may not always be feasible for the assistant to pick from prebuilt, e.g. i want a filler short video, or i want to add overlay")

- **The style.** `free` (Free), last in the built-in pack (review: first made it every default): 2D, no options, texts Title and Lines (rows), inputs Under
  (a video) and Image 1-3, sound a neutral underscore with one `hit` whoosh, Stills first by the default rule. Its
  guide keeps only the page contract and the drawing rules; the writer picks look, palette, fonts (four OFL faces
  copied in from the other styles: Inter, Barlow Condensed, Libre Caslon Text, Nunito), motion and camera. Its
  starter draws a gradient (or the Under frame), then the title and lines one after another; over a clip, as a lower
  third. Thumb and loop from its own golden render.
- **2D only** (call): 3D needs a GPU host and Free's point is to go anywhere; a 3D look is a prebuilt 3D style.
- **Under.** The page draws `inputs/under/<floor(t × fps)>.jpg` under everything (cut by the workspace on demand and by
  the render up front, as phase 2 built); `setup()` finds the clip's last frame once (one probe, a binary search when
  the clip is shorter), so render(t) holds it past the clip's end and stays pure. `render(t)` is async (the runner
  and the workspace already await it).
- **The length** (call): studio defaults it when `length_s` is absent: the first of the style's video inputs given,
  its take's `video.duration_s`, held to 2-1200 s (generic, not Free-only). The Assistant need not pass it; Create sets
  its Length chip to the clip's whole seconds, rounded down, when a clip is picked, and back to 10 s when it is cleared
  (the web always sends a length).
- **The clip's sound** (call, beyond the ask: an overlay that went silent would be wrong): the render keeps the
  video input `under`'s own sound under the shot whatever the Sound chip (any other video input stays silent: a
  pack's background clip), music at half over it, effects at half the music; the fake echo/code too.
- **No API version bump**: 1.137 is unreleased (alpha.11); the defaults are written on `CodeShot.length_s`, the
  catalog and contracts/README.md (Code shots: the writer, Free and the mix).
- **Magic (plan 60)**: its inputs are @ picks whose kind must match the slot, so Under takes a block's video take;
  its length comes from the block, so the default above never applies there. Generate from board's "picker's first
  style" stays Cutline (Free is last).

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
- **2026-12-06, Generate key on long shots:** over 10 min of render the key shows the render time and tokens
  ("render ≈ 1 h 35 min · 600k tokens"), not the total (owner: "Keep render time").

-
