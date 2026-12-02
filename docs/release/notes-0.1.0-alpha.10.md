The tenth alpha of helmstudio, a local-first AI studio for images, video, voice, music and sound on your own Mac and NVIDIA machines. This one turns Magic into film pre-production: sheets, storyboard panels and an animatic before the shots. Expect rough edges and breaking changes between releases; please [report what breaks](https://github.com/janishar/helmstudio/issues).

**Breaking:** Magic boards made before 0.1.0-alpha.10 are removed; their takes stay in the Gallery.

Docs: **https://helmstudio.in**

## Install

**Mac, updating from 0.1.0-alpha.2 or later:** the app updates itself. Choose **Check for updates…** in its menu (or wait for its daily check), then **Install**. Your work and settings stay; on its first open it pulls the new images and removes the old ones.

**Mac, new install (Apple Silicon, prototype):** download `helmstudio-0.1.0-alpha.10.dmg` below, drag **helmstudio** to Applications and open it the first time with **right-click › Open** (ad-hoc signed). First open sets everything up in one window; no Docker needed. From 0.1.0-alpha.1, replace the app by hand once.

**Windows and Linux (Docker):**

1. Install Docker: Docker Desktop on Windows (with WSL2, its default); Docker Engine with the Compose plugin, or Docker Desktop, on Linux.
2. Make a folder and download `compose.yml` below into it.
3. In that folder, start it the first time with your admin account:

   ```sh
   HELMSTUDIO_ADMIN_EMAIL=you@example.com HELMSTUDIO_ADMIN_PASSWORD='10 characters or more' docker compose up -d --wait
   ```

   On Windows, put those two lines in a `.env` file beside `compose.yml` instead and run `docker compose up -d --wait`.
4. Open http://localhost:8300 and sign in.

Updating from 0.1.0-alpha.9: download the new `compose.yml` over the old one and run `docker compose pull && docker compose up -d --wait`; your data stays.

NVIDIA on Windows or Linux: the runners run on the machine itself, on your own NVIDIA driver (no CUDA image): install the driver, ffmpeg and uv (optionally SGLang for MiniMax H3 video), then `make runners-nvidia`. Guide: [docs/guides/nvidia-linux.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.10/docs/guides/nvidia-linux.md). Updates, settings and more: [deploy/release/README.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.10/deploy/release/README.md).

**From source:** see [Install and run](https://helmstudio.in/start/install/).

Download models on the **Models** screen; each keeps its own licence.

## What's new

- **Magic pre-production.** A board runs like a film: script, breakdown, Look book, character, prop and place sheets, storyboard panels (Action, Line, Camera), Play as an animatic, then shots. One Look per board on every picture and shot. The Assistant breaks a script down into assets, sheets, frames and panels.
- **Dynamic sheets.** Each sheet's grid fits its subject (Tall, Wide, Flying, Serpent, Tiny; Prop; Place), drawn as one picture and cut on its own lines. **Save as layout** keeps your own grid for the next assets of that kind.
- **Freeform assets.** A fourth asset kind with no sheet: pictures from their own prompts, for anything that is not a person, object or place, or for your own pictures.
- **Angle pick.** A panel's words pick the sheet view it sends: "from behind" the back, "in profile" the side, "close-up" the head, "reverse angle" a place's reverse.
- **MiniMax H3 Turbo 4 for References** (4 steps), the default in Magic and the Assistant; picking a LoRA sets its steps.
- **What went in** and **Compare with original** on any take: the prompt, every picture, video and sound sent (a sheet cell named), and an A/B wipe against the original. From the Gallery, Create, Magic, the Timeline and batch review.
- **Block dialog without scrolling.** One screen: settings as dropdowns in the top bar, the prompt filling its column, references as a grid.
- **Stack by block.** Every take of the same Magic panel or shot is one Gallery stack.
- **The Assistant:** a model chip (model, thinking, context), the model's real window (1M for API providers), cache reads counted, and on Your Claude subscription its prompt counted once.
- **Music, sound and voice prompts** follow their makers' official guides; MiniMax Music 3 gets Key and BPM.
- **ACE-Step 1.5 XL sft**: the best-quality ACE-Step model, 50 steps with guidance, about 2.5 times XL turbo's time; Steps set themselves (Auto).
- **Longer takes.** Listen hears up to 10 minutes of audio (video stays 2), Revoice takes up to 10 minutes, and Qwen3-TTS and ZONOS3 voice-overs up to about 10 minutes (9000 characters). m4a uploads work in every audio input.
- **MP3 or WAV.** Every download of a voice, music or sound take asks MP3 (320 kbps) or WAV.
- **Faster tests:** the full contract suite in about 18 min (was 23).
- **Fixes:** panels no longer draw two of each person or paste sheets together, Redraw takes stay on their panel, open dialogs follow the board, a block with no model runs a real one (not Echo), sheets cut as drawn, a name holding a pick word no longer fails Run panels, studio starts on a fresh install with no plugins folder, and more.
- The Assistant and `helm mcp` can do all of the above.

## Known limits

Same as 0.1.0-alpha.9 (see its [notes](https://github.com/janishar/helmstudio/releases/tag/v0.1.0-alpha.9)), and:

- MiniMax H3 References time estimates run 2 to 2.5 times low.
- Turbo 4 for References has not been run on an NVIDIA GPU yet.
- Sheet box picks ignore time of day.
- Close camera words lose to full-body crops.
- Listen on 10 minutes of audio and 10-minute voice-overs are not timed on the Mac yet.
- ACE-Step XL sft has not been run on an NVIDIA GPU yet.

## Checksums

`SHA256SUMS` below covers `helmstudio-0.1.0-alpha.10.dmg` and `compose.yml`.

Container images: `ghcr.io/janishar/helmstudio-{web,studio,pipelines,auth,files,kong,seaweedfs,media-tools,setup}:0.1.0-alpha.10` (linux/amd64 and linux/arm64).

Full list of changes: [CHANGELOG.md](https://github.com/janishar/helmstudio/blob/v0.1.0-alpha.10/CHANGELOG.md).
