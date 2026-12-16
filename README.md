<p align="center">
  <img src="docs/brand/logo/a-as-drawn/app-icon.svg" width="96" height="96" alt="helmstudio logo">
</p>

<h1 align="center">helmstudio <sup>alpha</sup></h1>

<p align="center">
  <strong>Wire the models. Direct the film.</strong><br>
  A local-first AI studio for images, video, voice, music and sound. It runs open-weight models on your own Mac and NVIDIA
  machines, and keeps every take with how it was made.<br>
  <strong>New in alpha.18:</strong> record from a mic, stretch and sidechain in the Mixer, Add a machine from Hosts, and Gallery grouped by session.
</p>

<p align="center">
  <strong>Alpha:</strong> helmstudio is in early development. Expect rough edges and breaking changes between
  releases; please <a href="https://github.com/janishar/helmstudio/issues">report what breaks</a>.
</p>

<p align="center">
  <img src="docs/images/readme/badge-status.svg" alt="Status: alpha">
  <a href="LICENSE"><img src="docs/images/readme/badge-licence.svg" alt="Licence: Apache-2.0"></a>
  <a href="https://helmstudio.in"><img src="docs/images/readme/badge-docs.svg" alt="Docs: helmstudio.in"></a>
  <img src="docs/images/readme/badge-runs-on.svg" alt="Runs on Apple Silicon and NVIDIA">
</p>

<p align="center">
  <a href="https://helmstudio.in/start/install/">Install</a> ·
  <a href="https://helmstudio.in/start/introduction/">What is helmstudio</a> ·
  <a href="https://helmstudio.in/models/">Models</a> ·
  <a href="https://helmstudio.in/mcp/">Use it from Claude</a> ·
  <a href="https://helmstudio.in/reference/architecture/">Architecture</a>
</p>

<p align="center">
  <img src="docs/images/readme/hero.jpg" alt="Create: an LTX-2.5 take of Mara under an umbrella, its takes strip, Use in, the prompt and Generate, Canvas and Quality on the right" width="100%">
</p>

## What you can do

- **Create images, video, voice, music and sound.** Pick a model, write a prompt, make takes. Music makes songs
  with lyrics and sections (ACE Music V1 Flash by default, up to 10 minutes with its score); Sound makes effects from words or for a video. Call characters and places by name
  with `@`, and set a look (film, camera, colour, lighting) once. Each setting chip under the prompt opens a small
  popup; one button opens them all.
- **Make code shots.** Titles, credits, maps, explainers and charts as short films: pick one of 17 styles (ink wash, vector,
  silent film, stained glass, pixel art, 3D pop-up book, map journey…), write a prompt, and an AI writes the page as
  code. Check its stills, Fix with one line, then Render frame by frame, up to 4K, 60 fps and 20 minutes, with music
  and effects (a gull, waves) the writer cues, from our own models. Your photos and clips go in as inputs. Edit a take with one line, or re-render it
  from its own code at a new size or length for 0 tokens. Use a code shot on a Magic block too, and add your own
  style packs as plugins. Any writer: an API provider, a local server or your Claude subscription.
- **Mix in the Mixer.** A multitrack mixer next to Magic: channel strips (fader, pan, mute, solo, meters, 8-band EQ,
  compressor; cut bands up to 48 dB/oct; sidechain: the kick ducks the bass), record from a mic, time-stretch and
  pitch-shift a clip on its own, snap to the playhead and other clips, groups and FX buses (reverb, delay, chorus) with sends, automation, and a master with loudness. Split a
  song into stems, regenerate part of a stem or song (Repaint, Cover, New take) with versions to A/B, add a new part
  that fits the song (Lego), loop a clip, then export the mixdown or send the mix or its stems to the Timeline or Magic.
- **Turn an image into an SVG.** Image → SVG (Unlimited-SVG) makes logos and title art editable vectors; a code shot
  in the Vector style draws, assembles, morphs or pops them on the beat.
- **Direct a film in Magic.** A board run like a film: a script broken down into characters, props, places and
  freeform assets, each drawn as one sheet whose grid fits it (save your own as a layout); storyboard panels (Action,
  Line, Camera) that send the sheet view their words name; Play as an animatic, wipes and fades included; then the shots, and voice and music
  tied to them. Every block shows a preview and can be rerun, stopped or set louder or quieter. Export opens the Export
  settings over the board, or Send to Timeline cuts it further. Ask the Assistant and its built-in Magic director breaks down the
  script, makes the sheets, panels and shots, and gives each speaking character a voice.
- **Change the size and frame rate later.** A Magic board or a Timeline sequence takes a new size (9:16 1080 × 1920
  among the presets) and any frame rate after it is made, in one undoable edit; shots made at the old size are fitted
  and scaled, with a badge and Run again at the new size. Each clip or block can fit on its own (Fit, Fill, Fit width,
  Fit height) and play slow or fast to fill its length, with the sound keeping its pitch. Slow-mo fill makes the new
  frames with RIFE (seconds) or GIMM-VFI (best, minutes); the original take stays and each fill is a version.
- **Revoice and upscale a video take.** Give each speaker a new voice with the timing kept, so the lips still
  match; or upscale a take with SeedVR2 to the canvas, 1080p or 2×. From the Gallery, a Magic shot or a Timeline
  clip; Magic can draft a shot and upscale it in one run.
- **Fade, crossfade and duck the sound.** Drag fade handles on any audio clip on the Timeline or block in Magic;
  two touching clips crossfade, and music dips under the voice. The fades carry to the player, Send and Export.
- **Work with the Assistant.** An in-app assistant drives every screen: it fills the form, wires the graph, places
  clips, builds Magic boards and asks before anything that costs GPU time. You see each step live as it works, and
  each has its own Undo. It reads the files you
  attach (images, audio, video, text, any PDF) or `@`-mention, shows takes right in its answers, keeps your film's shot list across chats, and reads each
  model's guide (its good settings and pitfalls) before it uses it. It watches a video as a grid of frames with
  their times, reads exact facts (length, loudness, silence, cuts), and listens to a take with Qwen3-Omni to judge
  the sound. Open it from the Assistant drawer, dock it or
  drag it anywhere on the screen; the first launch opens it with a setup message. Stop frees it at once, and long runs
  go on in the background with a result card when they end.
- **Set up in one place.** **Settings** sits at the foot of the rail: **You** (Account, Appearance: theme and Wave or Bars waveforms, Memory, Storage: disk use
  in one place), and for admins **AI** (the Assistant, In pipelines, Providers, Plugins) and **Studio** (Users, Hosts,
  API keys). Editors open
  as dialogs.
- **Let it run in Auto mode.** Turn on Auto in a chat and the Assistant makes safe local takes and safe saves
  without asking, within caps an admin sets. It still asks before deletes, overwrites and anything that leaves your
  machines; every auto step has Stop and Undo.
- **Edit takes with media tools.** Crop, resize, rotate or convert an image; trim, speed up or re-sound a video;
  trim, level or join audio. Each edit is a new take with Undo, from the Gallery or by asking the Assistant.
- **Extend it with plugins and skills.** Settings › Plugins turns on model providers and Assistant tools such as web
  search (no key needed), or, on the Mac, your own Claude plan through Claude Code you sign in to yourself (off
  by default, only for you, no key to paste). Skills teach the Assistant a craft (Animator, Cinematic filmmaker, Code shots, Long songs, Music video: a song to a finished
  music video, and the always-on Magic director); add your own by
  dropping a folder into `~/.helm/plugins/`.
- **See a workflow two ways.** Every workflow is a small graph of typed steps, shown as a **Studio** form or as a
  **Graph** on a node canvas. Editing one edits the other.
- **Run pipelines while you are away.** Chain workflows and run them over a list. Agent nodes judge each take
  against your checklist, rewrite the prompt and retry, and learn from the takes you keep.
- **Keep everything in the Gallery.** Every take keeps the exact settings and inputs that made it: **What went in**
  shows them, **Compare with original** wipes an edit against its source. Group takes by similar, name or session. Star any take, clip or block, anywhere. Send any take to Create, a pipeline or the
  timeline.
- **Cut on the Timeline.** Put takes in a sequence, direct new shots and voice lines in place, trim, blade and
  ripple, and export. **Export settings** has presets (YouTube, Reel 9:16, ProRes master) and chips for codec
  (H.264, H.265, ProRes), size, frame rate, quality, audio and range, as .mp4 or .mov, an Upscale choice (Fast, Sharp, Natural, Best)
  and Save to Gallery or Download. Clone a sequence to try another cut; an untitled one is named from its shots.
- **Right-click anything.** Clips, takes, Magic blocks, nodes, chat answers, models and list rows each have their own menu with
  its shortcuts; text fields get Cut, Copy, Paste and Insert @….
- **Manage models.** Download weights per machine, pick variants (Base, Turbo, Distilled, int8, fp8),
  add optional add-ons, and upload LoRAs to a shared library. Image and video start on the fast Turbo variants.
  Turn a model off to hide it everywhere until you turn it on.
  Keep weights in several folders per machine, such as an external drive; an unplugged one shows as not connected. Each host's memory budget is Automatic (the Mac's GPU
  limit) or your own number.
- **Use it from Claude.** `helm mcp` gives Claude Code, Claude Desktop and other MCP clients the same tools as the
  Assistant: Magic boards, voice design, audio uploads, batches and timelines. Costly or destructive tools ask first.
  In the Mac app, Settings › Connect Claude Code sets it up in one click.
- **See what is down.** When a runner or the studio stops, the logo gets a red dot; click it for each part's state.
  While the app restarts, the browser shows a "helmstudio is starting" page that retries by itself.
- **Host it for a team.** Self-hosted and multi-user. An admin adds accounts; each person sees only their own work.
  Nothing you make leaves your machines.
- **Install it your way.** On a Mac, `helmstudio.app` runs the whole studio with a menu-bar item and updates itself
  (Apple Silicon, no Docker needed), over https with HTTP/2. On Windows and Linux, Docker and one `compose.yml` run the release images (Intel/AMD
  and ARM). [Releases](https://github.com/janishar/helmstudio/releases).

## A look inside

<p><img src="docs/images/readme/magic.jpg" alt="Magic board The Last Tide: the stage strip, assets, script scenes, storyboard frames with panels, three shots with joins, voice lines, music and sound lanes, the player and Shot 2's side panel" width="100%"></p>
<p><b>Magic.</b> Direct a short film on one board: characters and places, a storyboard, shots, voice, music and sound in lanes, played as an animatic and exported in one step.</p>

<p><img src="docs/images/readme/code-shots.jpg" alt="Create, Code: a finished code shot in the Brushtale style, its Writing, Preview, Fixing, Sound and Rendering steps, the style and options on the right" width="100%"></p>
<p><b>Code shots.</b> An AI writes the film as code; check its stills, Fix with one line, then Render.</p>

<table>
  <tr>
    <td width="50%"><img src="docs/images/readme/assistant.jpg" alt="Create with the Assistant docked on the right: three starter asks, Auto and the Qwen4 35B model, LTX-2.5 in the model chip"></td>
    <td width="50%"><img src="docs/images/readme/timeline.jpg" alt="Timeline of Rainy bus v3: the preview, the tool row (Select, Trim, Blade, Range, Overwrite), the tracks, and a New shot directed into the gap at 0:36"></td>
  </tr>
  <tr>
    <td><b>Create + Assistant.</b> Ask in plain words: the Assistant fills the form, rings what it changed, and asks before it uses the GPU.</td>
    <td><b>Timeline.</b> Cut a film with Select, Trim, Blade, Range and Overwrite, snap and zoom, and direct a new shot into a gap.</td>
  </tr>
  <tr>
    <td><img src="docs/images/readme/pipeline.jpg" alt="Pipeline graph Still to clip: Inputs, Qwen Image, a Judge agent node, LTX video, a Gate with its retry loop and Out, the Judge's settings, and Batch 12 waiting"></td>
    <td><img src="docs/images/readme/gallery.jpg" alt="Gallery grouped by session: Making-of narration, Jungle song (folded), I Learned to Fly and No session"></td>
  </tr>
  <tr>
    <td><b>Pipelines.</b> Fox stills become clips while you are away. A judge checks each take, keeps the best, retries the rest, and waits for you when none pass.</td>
    <td><b>Gallery.</b> Every take with what made it, grouped by session, name or similar takes.</td>
  </tr>
  <tr>
    <td><img src="docs/images/readme/mixer.jpg" alt="Mixer, Hill theme mix: stem tracks with section markers, channel strips with effects and meters, the master at -14.2 LUFS, and the Vocals track panel"></td>
    <td><img src="docs/images/readme/models.jpg" alt="Models: Qwen Image 2.1, LTX-2.5 and Stems with their variants, sizes and loaded state, Folders and Host mac"></td>
  </tr>
  <tr>
    <td><b>Mixer.</b> Split a song into stems, mix them on channel strips with effects, and export or send to the Timeline or Magic.</td>
    <td><b>Models.</b> Variants, sizes, licences and which machine has them; downloads per host.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/readme/mac-app.jpg" alt="The Mac app first run: Setting up in dark and light, and the Models folder step"></td>
  </tr>
  <tr>
    <td colspan="2"><b>Mac app.</b> Sets up the studio on first run; a menu-bar item keeps it running.</td>
  </tr>
</table>

<sub>Screens are from the approved design boards in <a href="docs/mock/">docs/mock</a>. Every picture in them was made by helmstudio with Qwen Image Turbo.</sub>

## Models

Weights are never in this repository. An admin downloads them per machine on the Models screen, and each keeps its
own licence.

| Family | Makes | Mac | NVIDIA |
|---|---|---|---|
| [Qwen Image 2.1](https://helmstudio.in/models/qwen-image/) | Images, edits | Base, Turbo | Base, Turbo, fp8 |
| [MiniMax H3 Image](https://helmstudio.in/models/minimax-h3-image/) | Images, edits | Base int8, Base | Base, fp8 |
| [Ideogram 4.6](https://helmstudio.in/models/ideogram/) | Images with text, edits, colour palettes | Dev | Dev (untested) |
| [LTX-2.5](https://helmstudio.in/models/ltx/) | Video with sound | Distilled, Dev (MLX) | Distilled fp8, Dev int8 |
| [MiniMax H3](https://helmstudio.in/models/minimax-h3/) | Video with sound | Base int8, Base (native `h3`), Turbo 8 and Turbo 4 LoRAs | Base fp8 (SGLang), Turbo 8 and Turbo 4 LoRAs |
| [Qwen3-TTS](https://helmstudio.in/models/qwen3-tts/) | Voice-over, voice design, dialogue | Custom voice, Voice design | Custom voice, Voice design |
| [ZONOS3](https://helmstudio.in/models/zonos3/) | Voice-over, dialogue | Mini | Mini |
| [ACE Music V1 Flash](https://helmstudio.in/models/ace-music/) | Songs up to 10 min with their score, Cover, Retake | BF16 (MLX) | Declared (untested) |
| [ACE-Step 1.5](https://helmstudio.in/models/ace-step/) | Songs with lyrics, Repaint, Cover, Lego | 2B turbo, 2B base, XL turbo, XL sft, XL base | 2B turbo, 2B base, XL turbo, XL sft, XL base |
| RIFE, GIMM-VFI | Slow-mo frame fill | RIFE 4.25, GIMM-VFI-R | RIFE 4.25, GIMM-VFI-R (untested) |
| [Unlimited-SVG](https://helmstudio.in/models/unlimited-svg/) | Image → SVG | Base | Base (untested) |
| [MiniMax Music 3](https://helmstudio.in/models/minimax-music3/) | Songs with lyrics | Base | Base |
| [YuE2-3B](https://helmstudio.in/models/yue2/) | Songs with lyrics (Plan Full, Melody or Off), instrumentals, covers (SheetSage2, dev and source installs), score editing | Base | Base (untested) |
| [Stable Audio 3](https://helmstudio.in/models/stable-audio-3/) | Sound effects | Small SFX | Small SFX |
| [MMAudio](https://helmstudio.in/models/mmaudio/) | Sound from text or a video | Large 44k v2 | Large 44k v2 |
| [Revoice](https://helmstudio.in/models/revoice/) | New voices for a video's speakers | Seed-VC v2, DiariZen, htdemucs | Same (untested) |
| [SeedVR2](https://helmstudio.in/models/seedvr2/) | Video upscale | 3B, 7B | 3B, 7B (untested) |
| Stems | Split a song into stems | htdemucs, BS-Roformer-SW | Same (untested) |
| Real-ESRGAN, PiperSR | Export upscale | Fast, Sharp, Natural | Fast, Sharp (untested) |
| [Ask](https://helmstudio.in/models/ask/) | Text answers about takes | Qwen3.8 27B, Qwen3-VL 8B | Qwen3-VL 8B |
| [Qwen3-Omni 30B](https://helmstudio.in/models/qwen-omni/) | Listens to a take for the Assistant (llama.cpp) | GGUF Q8_0 | none |
| Qwen2.5-Omni-3B | Listens when Qwen3-Omni cannot run (short answers) | GGUF Q8_0 | none |
| Qwen3-ASR 1.7B | Writes down the speech for listening | Base | none |
| Code shots | Films written as code (any writer: API provider, local server, Your Claude subscription) | Renders here | Not yet |

Variants, precision, add-ons, LoRAs and licences: [helmstudio.in/models](https://helmstudio.in/models/).

## Documentation

The full docs are at **[helmstudio.in](https://helmstudio.in)**.

| Start | Use | Reference |
|---|---|---|
| [What is helmstudio](https://helmstudio.in/start/introduction/) | [Create](https://helmstudio.in/studio/create/) · [Code shots](https://helmstudio.in/studio/code-shots/) | [Architecture](https://helmstudio.in/reference/architecture/) |
| [Install and run](https://helmstudio.in/start/install/) | [Magic](https://helmstudio.in/studio/magic/) · [Mixer](https://helmstudio.in/studio/mixer/) · [Assistant](https://helmstudio.in/studio/assistant/) | [API overview](https://helmstudio.in/reference/api/) |
| [Hosts and runners](https://helmstudio.in/start/hosts/) | [Pipelines and batches](https://helmstudio.in/studio/pipelines/) | [MCP (use it from Claude)](https://helmstudio.in/mcp/) |
| [The Mac app](https://helmstudio.in/start/mac-app/) | [Gallery](https://helmstudio.in/studio/gallery/) · [Timeline](https://helmstudio.in/studio/timeline/) | [MCP tools](https://helmstudio.in/mcp/tools/) · [helm CLI](https://helmstudio.in/mcp/helm-cli/) |
| [Production on a Mac](https://helmstudio.in/start/production/) | [Models](https://helmstudio.in/studio/models/) · [Settings](https://helmstudio.in/studio/settings/) | [FAQ](https://helmstudio.in/help/faq/) · [Troubleshooting](https://helmstudio.in/help/troubleshooting/) |

The design plan and decisions live in [docs/](docs/README.md).

## Install

**Mac:** download the `.dmg` from the [latest release](https://github.com/janishar/helmstudio/releases) (Apple
Silicon; right-click › Open the first time).

**Windows and Linux:** install Docker (Docker Desktop on Windows, with WSL2), download the release's `compose.yml`
into a folder, and in that folder:

```sh
HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
```

Then open http://localhost:8300. (On Windows put the two values in a `.env` file beside `compose.yml` and run
`docker compose up -d --wait`.) With an NVIDIA card, run the GPU runners on the machine itself:
[docs/guides/nvidia-linux.md](docs/guides/nvidia-linux.md). Details:
[deploy/release/README.md](deploy/release/README.md).

### From source

The steps below run it from the source on a Mac.

Needs a Mac with Apple Silicon, Docker with Compose 2.20 or later (OrbStack or Docker Desktop), `make` and `openssl`.
The native runners also need [uv](https://docs.astral.sh/uv/), the Xcode Command Line Tools, CMake and Rust.

```sh
git clone https://github.com/janishar/helmstudio.git && cd helmstudio
make envs                 # the .env files from their examples
# now set ADMIN_EMAIL and ADMIN_PASSWORD in auth_service/.env
make up                   # makes the secrets, builds, starts, waits until healthy
open http://localhost:8300
```

Sign in as the admin and add people on Settings › Users (there is no public sign-up). The stack ships a test host with an Echo workflow, so you
can try the studio before any model is installed. For real models, start the runners on this Mac:

```sh
HELMSTUDIO_MODELS=~/models make runners    # torch, mlx and native, in the background
```

Weights are read from `HELMSTUDIO_MODELS` and never downloaded into an image. Download them on the Models screen.

| Command | What it does |
|---|---|
| `make up` / `make down` | Start the stack and wait until healthy / stop it (the data stays) |
| `make logs s=studio` · `make ps` | Follow one service's logs (no `s`: all) · show what is running |
| `make runners` / `make runners-stop` | Start / stop the native runners of this Mac |
| `make prod` | Run the checkout as production next to the dev stack (Kong on 8400) |

To use the studio from Claude Code, build the CLI, sign in once in a real terminal (it asks for the password), and
add it as an MCP server ([details](https://helmstudio.in/mcp/)):

```sh
make -C cli build
cli/bin/helm login --url http://localhost:8300 --email <your ADMIN_EMAIL> \
  --api-key-file deploy/secrets/helm_api_key
claude mcp add -s user helmstudio -- "$PWD/cli/bin/helm" mcp
```

Add an NVIDIA PC or another Mac: Settings › Hosts › **Add a machine** gives one command to paste on it
([Hosts and runners](https://helmstudio.in/start/hosts/)). Production on a Mac:
[Run in production](https://helmstudio.in/start/production/).

<details>
<summary><b>Operations notes</b> (test stack, runners, GPU hosts, ports, upgrades)</summary>

**Test stack.** `make test` runs the black-box contract suite through Kong on its own stack, `helmstudio-test`
(Kong 8390, Postgres 5464, NATS 4323, S3 8434 and 8444). `make test T="tests/test_x.py"` runs only those; `make
test-down` stops it. `make resilience` restarts each service mid-run and checks the stack recovers.
`.tools/test-db` gives the services' DB tests a Postgres. Tests never touch the dev stack.

**Native runners.** On Apple Silicon there are three envs, each its own process: `torch` (PyTorch MPS; uv project
`runner_service/`), `mlx` (MLX; uv project `runner_service/envs/mlx`) and `native` (packs that run a native binary
as a child process, such as MiniMax H3 video through the vendored `h3` in `runner_service/vendor/h3c`). They join
the stack over loopback: NATS on `4322` as `runner_mac_<env>` (each may only consume its own `cmd.run.mac.<env>`)
and the S3 API on `8433`. Each has a pid file and a log in `runner_service/.run/`, a `GET /health` (torch `8091`,
mlx `8092`, native `8093`), and a small supervisor that restarts it after a stall. One Mac is one memory budget:
studio admits a run only when its planned peak fits, and otherwise asks the env holding the least recently used
components to unload them first.

**GPU hosts.** A Linux machine with an NVIDIA GPU joins as another host; only its runner runs there, in a container
with the NVIDIA runtime (`deploy/gpu-host/`, with its own README). It reaches only NATS and the object store, over
TLS, with its own NATS user and S3 identity. `make gpu-host-secrets GPU_HOSTS=<h>` makes its credentials (the
running stack reloads); set `STACK_TLS=on` in `deploy/.env` and `make up`; `make gpu-host-tunnel` opens an SSH
reverse tunnel.

**Ports.** Published on 127.0.0.1 only, set in `deploy/.env`: Kong `8300`, Postgres `5463`, NATS `4322`, S3 `8433`
(and S3 https `8443` with `STACK_TLS=on`). Production uses 8400, 5465, 4324 and 8435.

**An older data volume.** A `pgdata18a` volume that predates a service's database gets it once from
`deploy/postgres/init.sh` (idempotent):

```sh
.tools/make-secrets
docker compose -f deploy/docker-compose.yml -f deploy/compose/fake.yml up -d --wait postgres
docker compose -f deploy/docker-compose.yml -f deploy/compose/fake.yml \
  exec -T postgres sh /docker-entrypoint-initdb.d/init.sh
make up
```

</details>

## Architecture

helmstudio is a set of small services behind one gateway (Kong). Go services own sign-in, users and API keys
(`auth_service`), the studio's API and the run dispatcher (`studio_service`) and signed file links
(`files_service`). Python runners load the models and make takes (`runner_service`), and a LangGraph service runs
batches, agent nodes and the Assistant (`pipelines_service`). Postgres holds the data with row-level security per
user, NATS JetStream carries commands and events, and an S3 store holds the media. The web app is Next.js
(`web_service`) and `cli/` builds the `helm` command and its MCP server. More:
[Architecture](https://helmstudio.in/reference/architecture/) and [docs/plan/13-services.md](docs/plan/13-services.md).

<details>
<summary><b>Repository layout</b></summary>

```
contracts/         openapi.yaml, NATS message schemas, registry schema, fixtures, check.py
contract_tests/    black-box suite through Kong: the gate for every change
helmgo/            shared Go framework
kong/              gateway config and the API-key plugin
auth_service/      Go: sign-in, users, roles, API keys
studio_service/    Go: /v1/studio (sessions, workflows, runs, events, hosts, batches, timelines)
files_service/     Go: signed /files links from the object store
runner_service/    Python: runs workflows (native envs torch, mlx and native; the fake runner in Docker)
pipelines_service/ Python, LangGraph: batches, agent nodes, the Assistant
web_service/       Next.js app and its BFF
cli/               Go: the helm command and helm mcp
plugins/           built-in plugins: skills, media tools (a container in the stack), web search, Claude subscription
deploy/            compose files, Postgres init, NATS config, secrets (git-ignored), gpu-host/
.tools/            make-secrets, copy-envs, nats-setup, storage-setup, test-db, create-admin, gpu-host-tunnel
docs/              the plan, guides, brand and the approved design boards
```

</details>

## Contributing

Issues and pull requests are welcome. The working rules are in [CLAUDE.md](CLAUDE.md); in short:

- **Contracts first.** [contracts/](contracts/) is the single source for everything that crosses a service
  boundary. Change it first, then the services, then run `make contracts-check`.
- **Services are isolated.** Each service has its own dependencies, lockfile, `.env.example`, Dockerfile and
  Makefile (`make test lint`). Services never import each other's code.
- **Tests gate the work.** Run the touched service's `make test lint`, `make contracts-check`, and the contract tests
  your change touches (`make test T="tests/test_x.py"`). Run the full `make test` once when a feature is done.
- **No secrets in git.** Secrets are files in `deploy/secrets/`, made by `.tools/make-secrets`.

## Licence

Apache-2.0 (see [LICENSE](LICENSE) and [NOTICE](NOTICE)). Bundled third-party code keeps its own MIT, Apache-2.0 or
BSD-3-Clause licence (GIMM-VFI's model code, for slow-mo fill: S-Lab License 1.0, non-commercial). Model weights are not in this repository and keep their own licences.

Export's upscalers: Fast and Sharp are [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (BSD-3-Clause); Natural is
Powered by PiperSR from ModelPiper — https://modelpiper.com (weights CC BY 4.0).
