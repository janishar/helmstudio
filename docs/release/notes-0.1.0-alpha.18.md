The eighteenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. New: **record, stretch and sidechain in the Mixer**, **Add a machine** from Hosts, **Gallery grouped by session**, a **Wave** look for sounds, and fewer Assistant "Broken answer" ends. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.18.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.17 or earlier: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.18/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.18/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Mixer:** record from a mic onto a track at the playhead (count-in, level, Monitor); time-stretch and pitch-shift
  one clip on its own (length without pitch, pitch without length); sidechain a compressor to another track or bus,
  so the kick ducks the bass. Each is a mix op for the Assistant and `helm mcp` too.
- **Add a machine:** Settings › Hosts › **Add a machine** names it, makes its logins and shows one command to paste
  on an NVIDIA PC (Linux, WSL2) or another Apple Silicon Mac, over a tunnel or a direct TLS link (Tailscale or the
  LAN). Rename and remove hosts there too.
- **Gallery:** Group by session: each session a heading with its name, place and count, newest first.
- **Waveform look:** Wave (the default) or Bars, per device, with zoom in Create's player and the full-screen viewer
  (pinch, ⌘-scroll, − / +) that follows the playhead.
- **Assistant:** fewer "Broken answer" ends (a tool input wrapped once in `arguments` is unwrapped, not refused); it
  can open a mix in the Mixer, and starts a new session for an unrelated piece of work.
- **Export:** with Save to Download and an Upscale choice, the upscales the export made are cleared after the download
  (a failed or cancelled one keeps them for a fast retry).
- **Mac app:** a big export's save survives a storage restart (storage uses less memory; the save retries for about
  2 minutes, with a "Saving" line).
- **Fixes:**
  - Magic: a shot whose take is already the board's size no longer shows "Made at".
  - Slow-mo **Delete unused** removes the versions a newer one replaced.
  - A slow-mo fill started outside the board's edit shows its Waiting state on the shot and the Timeline clip.
  - Mixer Record no longer fails as "Mic blocked"; a keyed strip's title shows on its Comp chip only.
  - Magic's Sample board saves; a crowded header keeps its page title; Timeline: a move right after a trim keeps the trim.
- **Tests:** browser journeys (Playwright) for every alpha.18 feature; all 111 pass.

## Known limits

Same as 0.1.0-alpha.17 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.17)), and:

- The live preview clip while a video runs moved back to the backlog.
- Add a machine: the Mac app's forwarder is not yet tried against a real second machine; no IPv6.
- Mixer: CPU use with many sidechained compressors is not measured; MIDI, virtual instruments and effect plugins are
  not in yet.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.18.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,code,code-exec,setup}:0.1.0-alpha.18` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.18/CHANGELOG.md).
