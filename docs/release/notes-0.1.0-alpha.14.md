The fourteenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one brings **YuE2 songs** (long songs with vocals, Cover and an editable score), turning a model off, and FLAC and larger audio uploads. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.14.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.13 or earlier: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.14/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.14/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **YuE2 songs** (YuE2-3B): full songs with vocals up to about 12 minutes from lyrics and a style, a plan (Full or
  Melody) and an editable score; **YuE2 Cover** (a song in a new style, its melody read by SheetSage2; source and dev installs), **YuE2 Score**,
  and **Edit score…** on a take (tempo, sections, the ABC score) renders a new version. In the Mixer, New take and Cover
  run on YuE2 for a YuE2 song.
- **Song style as Tags or Text:** a toggle on the style field; Text is a growing box with line breaks kept (structured
  captions), up to 8 lines so the composer fits the screen.
- **Turn off a model** on the Models page or its card's menu: its workflows and presets leave Create, Magic, the Mixer,
  the pickers, the Assistant and `helm mcp` until turned on again. In the Mixer, each Regenerate item greys only when its
  own model is off.
- **Audio uploads up to 300 MB** (was 50 MB), **FLAC** accepted, and an Apple Lossless .m4a is converted to FLAC so it
  plays in the browser.
- **MiniMax Music 3 guide:** the maker's caption format (one voice kept by its label, a timeline per lyric tag) and
  songs over 5 minutes as parts.
- **Fixes:** the Mac app's mlx and code runners start again (also in 0.1.0-alpha.13.1).

## Known limits

Same as 0.1.0-alpha.13 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.13)), and:

- YuE2 is tested on the Mac only, not on NVIDIA; a song takes about 1.3 to 2 times its length on an M5 Pro (longer songs slower).
- Mixer EQ: no 12 or 48 dB cut slopes yet (alpha.15).
- On a short window (about 650 px tall) the Create composer still scrolls a little.
- The browser journeys (Playwright e2e) were not run for this release (the owner's own test run replaced them).

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.14.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.14` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.14/CHANGELOG.md).
