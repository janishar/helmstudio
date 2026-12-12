The fifteenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one brings **Ideogram 4.6**, **int8 weights on disk** for MiniMax H3 and LTX-2.5 (faster loads, half the disk), and a **Length** cap for YuE2. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.15.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.14 or earlier: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.15/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.15/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Ideogram 4.6 Dev** (a new image model): text to image and edits with up to 8 references in one model, a colour
  palette, a caption editor (Fields or JSON) with layout boxes and edit lists, Turbo 8 or 4 steps, sizes up to 4K and
  6:1, and Use in › Edit, Magic, the Assistant and `helm mcp`. A set caption greys Enhance; Reset brings it back.
- **int8 weights on disk:** MiniMax H3 and H3 Image (Base · int8, the default on Macs) and LTX-2.5 read pre-quantized
  int8 files: about half the disk and much faster loads. Base · int8 downloads from helmstudio's Hugging Face repos;
  Base downloads from the official repos (shared parts linked, not fetched twice).
- **YuE2 Length:** a cap per song (the Length chip, `helm run` and `helm mcp`), so a song stops with its words and can
  stay under the length where words blur.
- **Long songs** skill (a plugin, off until turned on): the Assistant makes a song longer than one run from your own
  words: split into parts, one style and seed, a voice test, then join and match the parts in the Mixer.
- **Fixes:**
  - Mixer: Regenerate runs on the latest mix instead of refusing "mix changed since you opened it"; Export shows
    its progress and can't start twice.
  - Create: YuE2 shows once in the Music model list; one failed or stopped run shows its tile alone ("N failed ·
    Clear" from 2).
  - Magic: an asset sheet made by the Assistant or `helm mcp` keeps its model, size, boxes and detail.
  - Ideogram: Enhance no longer fails; the caption editor's fields grow and expand, All settings and the tabs work
    while it is open, the colour wheel adds one swatch, and Run is full size.

## Known limits

Same as 0.1.0-alpha.14 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.14)), and:

- The first real downloads of MiniMax H3 and H3 Image Base and Base · int8 (from the official and helmstudio repos)
  were not tried before the release.
- Long songs is built but was not tried end to end.
- Ideogram 4.6 is tested on the Mac only; it runs int8 at load (no int8 files on disk).
- The browser journeys (Playwright e2e) were not run (moved to the backlog).

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.15.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.15` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.15/CHANGELOG.md).
