The thirteenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one brings **the Mixer**, Image → SVG, and video and any PDF for the Assistant. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.13.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.12: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.13/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.13/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new


- **Mixer.** A multitrack mixer next to Magic: channel strips (fader, pan, mute, solo, meters, EQ, compressor) in the
  Studio look, a master with loudness, volume and pan automation, zoom, and mixdown export. Split a song into stems
  (each stem toggle with its icon). Turn a track off and on; add a track from the + row; loop a clip (×2, ×4, ×8,
  To end); hide the Inspector or the console.
  - **Regenerate part:** Repaint, Cover or New take on a range of a stem or song, results as versions with A/B (key
    B) and crossfades; **New part (Lego)** makes a part that fits the song on a new track, on the ACE-Step 2B or XL
    base.
  - **Buses:** up to 4 FX buses (Reverb Room, Hall, Plate; Delay; Chorus) with pre or post fader sends, up to 4
    groups (a group may feed a group), an 8-band parametric EQ with draggable dots on tracks, groups, returns and the
    master, automation of bus faders, sends and effect settings.
  - **Send to Magic:** the mix or its stems to a board as music blocks.
- **Image → SVG** with Unlimited-SVG: logos and title art as editable vectors; a Create template and **To SVG…** on
  any image take; an SVG view (Preview, Code, Original; Copy SVG; Download SVG or PNG).
- **Code shots:** the **Vector** style draws, assembles, morphs or pops your SVG on the beat (Keep, Mono or Palette
  colours); single-line texts (narration) get one box per line.
- **ACE-Step 1.5 bases:** 2B base and XL base as more song models (50 steps with guidance), for songs, Repaint, Cover,
  Extend and Lego.
- **The Assistant attaches video** (MP4, with its facts) and **any PDF**: a long one is cut at a page with a note, a
  scanned one sends its first 4 pages as pictures.
- **`helm mcp` and the Assistant:** design and save a voice without a board, add to and edit the library, a video's
  first or last frame as an image take, save audio with a video (mux), save a workflow variant, LoRA upload, hosts,
  models, sessions and runs, rename takes; the Assistant runs workflows and deletes sessions and runs with a card;
  every Mixer action (edits, regenerate, buses, render, Send to Magic).
- **Fixes:** waveforms and Mixer playback load on 127.0.0.1 as on localhost; a Qwen3-TTS voice-design take no longer runs past its line or distorts; Split stems no longer fails on a
  gone input or a native runner restart; Magic's side panel shows 4 lines then More; Add from Gallery shows at most 5
  per row; a long dialog error wraps; the Mac app's menu opens over a full-screen app; the release workflow on current GitHub Actions.

## Known limits


Same as 0.1.0-alpha.12 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.12)), and:

- Image → SVG and the ACE-Step bases are tested on the Mac only, not on NVIDIA.
- Mixer EQ: no 12 or 48 dB cut slopes yet (alpha.14).
- The browser journeys (Playwright e2e) were not run for this release (the owner's own test run replaced them).
- The Mac app was checked by a short build-and-open only.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.13.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.13` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.13/CHANGELOG.md).
