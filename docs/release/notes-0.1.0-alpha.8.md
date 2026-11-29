The eighth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one lets you change a film's size and frame rate after it is made, and fit or retime each shot on its own. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.8.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.7: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.8/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.8/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Change a Magic board's size and fps after it is made.** The size chip in the board's header opens Canvas: presets (9:16 1080 × 1920 among them) or Custom in steps of 8, any frame rate, and the Fit (crop, fit width, fit height). Every block keeps its time in seconds. Shots made at the old size are fitted and scaled, with a grey badge that says their size ("848 × 480") and **Run again at W × H** in their menu. Big sizes warn when shots may not fit a host's memory. It is one edit, with Undo and a line in History.
- **Sequence settings on the Timeline.** The size chip opens the same choices for a sequence, any whole fps from 1 to 120, and Fit (whole picture, the default, as Export did before), Fill, fit width or fit height. Clips made at another size or fps are fitted and retimed in the player and Export, with the same badge and **Re-render at W × H**.
- **Each clip and block fits on its own.** Fit, Fill, Fit width or Fit height for an image or video, and **Slow or fast to fill** (0.25× to 4×) to make a take fill its length; audio keeps its pitch. Set it in the Timeline inspector, Magic's block dialog or the right-click menu; the player, Send and Export match.
- **Takes show their size and length** in Magic's frame and block dialogs and side panel: a video's size and seconds, an image's size, an audio's seconds.
- **Magic remembers each board's zoom** and scroll in this browser.
- **The Mac app's start list stays a compact card** on a large or full-screen window.
- The Assistant and `helm mcp` can do all of the above.

## Known limits

Same as 0.1.0-alpha.6 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.6); the Windows, NVIDIA and Turbo LoRA items are now planned for 0.1.0-alpha.9), and:

- A shot shown at a bigger size is scaled up, not remade: it is softer until you Run again (or Re-render) at the new size.
- A big canvas can make shots too big for a host's memory (long LTX shots most of all); Canvas warns, but does not stop it.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.8.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,setup}:0.1.0-alpha.8` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.8/CHANGELOG.md).
