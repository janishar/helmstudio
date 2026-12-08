The twelfth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one is **a redesigned studio**: every screen rebuilt to one design system, stars on any take, files for the Assistant, and a new Export dialog. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.12.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.11: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.12/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.12/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Redesign.** Every screen rebuilt to the new design system: the rail, buttons, dialogs, menus, cards, Create, Gallery, Magic, Timeline, Pipelines, Settings, Models and the Assistant. Create's kinds as icons, the page never scrolls; Settings pages at most 960 px wide with icons in the left panel, their editors open as dialogs; no underlined links; the rail answers a click at once.
- **Star anywhere.** A star on every take, clip, block and picker tile and in every right-click menu.
- **The Assistant attaches files:** pictures, audio, text files (txt, md, csv, json, srt, fountain…) and PDF text. A provider limit says why ("Claude limit reached · resets 4:30"); a lean 200k token window by default; each screen sends only its own tools; the floating Assistant's height drags.
- **Code shots:** an `Effects:` line places sound effects (a gull, waves) as cues; prompt-cache hits count a tenth against the token budget; a code take names its prompt in What went in.
- **Magic:** Play shows the transitions as Send bakes them (wipe, fade through black, morph); the player floats while the side panel stays open.
- **Timeline Export dialog:** a preview strip (first frame, length, size, fps, ≈ file size), presets as tiles, settings as cards, re-encode notes as warning chips. Big exports finish (multipart uploads no longer re-encode).
- **Create:** audio and video inputs named as such; What went in shows a song's lyrics, with Copy; Reuse settings.
- **Upscale** shows each model's peak memory against the budget; a step's run report shows as its stats.
- **Memory gate:** a local LLM server's memory is held only while it runs.
- **Mac app:** its stack serves the studio over https with HTTP/2; **Connect Claude Code** in Settings adds the helmstudio MCP server to Claude Code, signed in from the app.
- **`helm mcp`:** upload takes audio (wav, mp3, m4a), `batch_control`, `stop_batch`, `manage_timeline`, `delete_timeline`, `star_take`. The Assistant and `helm mcp` can do all of the above.

- Fixed before publish: Create's music stage no longer overlaps on short windows, the Timeline's Export button is never clipped, Gallery's full screen plays audio with its cover and waveform, and no browser focus outline shows anywhere (keyboard focus keeps the app's own ring).

## Known limits

Same as 0.1.0-alpha.11 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.11)), and:

- The Mac app's https and HTTP/2 and Connect Claude Code are tested, but not yet walked in a built app.
- The browser journeys (Playwright e2e) were not run for this release.
- The Assistant does not attach video yet (alpha.13).
- Code shots: single-line texts (narration) still get credits' Role and Name boxes.
- After an update, restart the Claude subscription bridge.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.12.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.12` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.12/CHANGELOG.md).
