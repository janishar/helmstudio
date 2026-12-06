The eleventh alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one adds **code shots**: short films an AI writes as code (titles, maps, explainers, 16 styles), rendered frame by frame, with sound; and Export settings with presets. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.11.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.10: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.11/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.11/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Code shots.** Pick a style, write a prompt, get a film: titles, credits, maps, explainers, charts. An AI writes the page, you check its stills (Fix or Render), then it renders frame by frame at any size up to 4K, up to 60 fps and 20 minutes. In Create under Video.
  - **16 styles:** Cutline, Brushtale (ink wash), Hand Crank (silent film), Foldstage (3D pop-up book), Tabletop (3D toy town), Lampshade (shadow puppets), Leadlight (stained glass), Gougework (woodcut), Blackout (3D noir), Facetland (3D low-poly), Deepfield (3D space), Eightfold (pixel art), Routeworn (map journey), Chalkline (chalk), Wordbeat (moving text), and Free (any look from the prompt; an Under clip for overlays). A style browser with search and moving previews.
  - **Your pictures and clips** as inputs: a photo's subject is restyled and animated, never drawn twice.
  - **Sound:** Off, Music, or Music + effects, made by our own models and mixed under the shot.
  - **Edit and Re-render:** change one line, or re-render from its own code at 0 tokens (new size, fps, length, text). Download code from any code take.
  - **Code shots in Magic:** a Code shot on a shot block, with the scene, cast and Look in its brief.
  - **Style packs as plugins:** a folder or .zip in `~/.helm/plugins`, turned on by an admin in Hub › Plugins.
  - Any writer model: an API provider, a local server, or Your Claude subscription. Code shots join model shots by stream copy at export.
- **Export settings.** Presets (Match sequence, YouTube 1080p and 4K, Reel 9:16, ProRes master) and chips for codec (H.264, H.265, ProRes 422 HQ), size, frame rate, quality, audio, range (whole or in-out) and host; .mp4 or .mov; exports up to 32 GB. One screen, no scrolling.
- **Magic Send and Export.** Send to Timeline makes the board's sequence once, then opens it; Export opens the Export dialog over the board.
- **Gallery name stacks.** Takes with nearly the same name (shot_01_v2, shot_01_final) stack together; a Names switch next to Stack.
- **The Assistant:** a Code shots skill, deletes takes with a card, an OpenAI-compatible preset for any local server, and the 30-day cache rate. On Your Claude subscription a tool call is paid once.
- **Timeline:** audio clips on A2 and audio tails past the picture's end (faded at export), empty slots striped, long exports no longer fail at the upload, the export dialog groups its reasons.
- **Everywhere:** vertical (9:16) media keeps its shape, dropdowns use the app's own menu, stale files are swept.
- **Mac app** rewritten in TypeScript (no change in use).
- The Assistant and `helm mcp` can do all of the above.

## Known limits

Same as 0.1.0-alpha.10 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.10)), and:

- Code shots render only on a Mac's code runner (NVIDIA hosts later); the Windows and Linux `compose.yml` runs their workspace, not the render; 3D styles need a GPU host.
- After an update, restart the Claude subscription bridge.
- Code shots: single-line texts (narration) get credits' Role and Name boxes; the prompt's "Sound:" line asks only for music, not effects.
- The memory gate holds a local LLM server's memory even while it is off.
- The Assistant attaches only pictures (other files: alpha.12).

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.11.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,setup}:0.1.0-alpha.11` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.11/CHANGELOG.md).
