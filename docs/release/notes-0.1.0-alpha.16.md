The sixteenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one brings **slow-mo fill** (RIFE and GIMM-VFI), **Assistant background runs**, **ACE Music V1 Flash** in Create, **Export upscale choices**, a **Storage** view and a **Music video** skill. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.16.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.15 or earlier: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.16/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.16/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Slow-mo fill:** make a video clip slower on the Timeline or in Magic and pick how to fill the new frames: RIFE
  (the default, seconds), GIMM-VFI (Best, minutes) or Repeat frames. A plain edge drag past the take's end offers the
  same. A bar on the clip shows the fill; the original take stays, each fill is a version to switch to, and
  **Delete unused…** clears the fills you don't use.
- **Assistant background runs:** Stop frees the Assistant at once and the run goes on. A wait past 20 s, the
  Background chip or any new message moves a run to the background; a result card and a toast arrive when it ends, and
  the header counts what is running.
- **ACE Music V1 Flash** (a new song model, Mac): songs up to 10 minutes with their score, now Create's default song
  model, with Cover, Retake, score editing and render. The Mixer and score editing elsewhere stay on ACE-Step 1.5 and
  YuE2.
- **Export upscale choices:** an Upscale card with Auto, Off, Fast and Sharp (Real-ESRGAN), Natural (PiperSR, Mac
  only) and Best (SeedVR2), each with its time; Stop stops it. **Save to** Gallery or Download (the file only).
- **LTX long clips and keyframes:** long clips decode in tiles, so a 13.4 s clip at 960x512 fits in about 29 GB instead
  of being refused. A shot from a frame on LTX Keyframes spreads the panel times over the clip, and the block dialog
  shows each panel with its time. LTX-2.5 downloads its int8 files; the bf16 files are an optional add-on, and
  Quality and Low memory are greyed without them.
- **Storage:** Settings › Storage shows disk use in one place (disks, models, takes and media, images, caches) and
  clears caches.
- **Music video** skill (on by default): the Assistant makes a music video end to end on a Magic board: the song, its
  sections as scenes, sheets, frames and panels, one LTX Keyframes shot per frame, RIFE slow-mo fill, then Export.
- **Mixer:** EQ cut bands at 12 or 48 dB/oct and Q by drag (as Ableton EQ Eight); clips, edges and ranges snap to
  the playhead and other clips (magnet in the toolbar, ⌘ skips).
- **MiniMax H3 Image:** references that would not fit memory shrink for that run (never below 1024 px); the take says so.
- **Fixes:**
  - Magic: a shot's reference strip shows each panel's own picture; a shot dialog's Takes show 5 a row; reference
    and take thumbs show the whole picture.
  - Timeline: snap reaches 8 px, as the Mixer's.
  - Slow-mo fill: no longer fails at its start; never blends across a hard cut inside a take (the nearer real frame
    repeats there).
  - Magic and Timeline: the player no longer goes black and jumps on a slowed shot.

## Known limits

Same as 0.1.0-alpha.15 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.15)), and:

- Assistant background runs were not tried by a user on dev before the release.
- ACE Music V1 Flash is tested on the Mac only; NVIDIA is declared, untested.
- Slow-mo fill and Export's Fast, Sharp and Best upscales are tested on the Mac only.
- The Music video skill was built from one real board; its full run was not repeated before the release.
- The browser journeys (Playwright e2e) were not run (in the backlog).

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.16.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.16` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.16/CHANGELOG.md).
