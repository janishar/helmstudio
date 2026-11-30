The ninth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one adds Revoice and Upscale for video takes, a calmer Gallery, and an Assistant that drives the whole app. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.9.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.8: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.9/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.9/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Revoice a video take.** Find its speakers and give each a new voice (a character's, a library voice, any audio take, or keep), timing kept so the lips still match. From the Gallery, a Magic shot's Sound menu or a Timeline clip.
- **Upscale a video take.** SeedVR2 3B (default) or 7B, to the canvas, 1080p or 2×, with its time and memory shown first and the sound kept. From the Gallery, a Magic shot or a Timeline clip. Magic's **Draft, then upscale** makes a shot in one run in about half the time; Export can upscale shots first.
- **A calmer Gallery.** Versions stack under their take (×N, a Versions strip), short names, where and when each was made, one Filter menu, sound as rows, a header that stays, and new takes appear without a reload.
- **MiniMax H3 References in Magic.** A shot's references: pictures, frames, other shots, voices and dialogue lines. Voice lines under 2 s are padded, no longer refused.
- **The Assistant drives the whole app.** Every right-click item, toolbar button and shortcut is its action too; it reads a screen's errors whole, looks before it says done, and fixes a Create form's errors itself. Replies are short; full screen has Compact and Relaxed.
- **Make views:** characters and props on a white background; a **No reference** switch.
- **Auto does more:** 40 takes and 120 GPU minutes an hour by default (was 8 and 30).
- **Turn off any block, lane or clip:** kept in place, skipped in Play, runs, Send and Export.
- **A video's own sound** shows in Magic and plays; **Detach sound** in Magic and on the Timeline.
- **Your Claude subscription** for your own pipeline steps and session names.
- **The official MiniMax H3 and LTX prompt guides** ship in their packs.
- **Mac app:** the VM's CPUs, memory and disk in Settings (⌘,); renaming in Magic works.
- **Fixes:** Play's sound when the app is opened at another host name, a card's play mark plays, long dialog titles, full-screen Expand on more text boxes, the Assistant no longer hangs on "Trying the edits", and more.
- The Assistant and `helm mcp` can do all of the above.

## Known limits

Same as 0.1.0-alpha.6 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.6); the Windows, NVIDIA and Turbo LoRA items are in the backlog), and:

- Revoice and Upscale run on the Mac only for now.
- Revoice's separator (htdemucs) is not on Hugging Face: Models downloads the rest; on a fresh Mac place htdemucs in the models folder by hand (Revoice shows as partly downloaded until then).
- Upscale at 1080p or 2×, and of long takes, is not measured yet: its time and memory estimates err high.
- The first Upscale downloads ComfyUI once.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.9.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,setup}:0.1.0-alpha.9` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.9/CHANGELOG.md).
