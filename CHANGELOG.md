# Changelog

## 0.1.0-alpha.18 (2026-12-16)

Mixer mic recording, stretch and sidechain; Add a machine from Hosts; Gallery grouped by session; a Wave look for sounds; Assistant fixes; browser journeys for every feature.

### What's new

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

### Known limits

- The live preview clip while a video runs moved back to the backlog.
- Add a machine: the Mac app's forwarder is not yet tried against a real second machine; no IPv6.
- Mixer: CPU use with many sidechained compressors is not measured; MIDI, virtual instruments and effect plugins are
  not in yet.

## 0.1.0-alpha.17 (2026-12-14)

A small fix release for MiniMax H3 Base fp8 (SGLang) on NVIDIA.

### What's new

- **MiniMax H3 Base fp8 (NVIDIA):**
  - The SGLang server stays loaded between runs of the same model and LoRA, so the next shot starts at once; it
    restarts when either changes, and stops on unload. Hosts shows it as loaded; progress counts the run's own steps.
  - The Turbo, Turbo Ref and Turbo 4 Ref add-ons run there too (Turbo 4: about half Turbo 8's time, look on par).
  - A 15 s block (362 frames) runs at 345 frames, SGLang's longest, instead of being refused.
  - Clear refusals: a missing `model_index.json` names the file; Turbo without torch in the runner names the fix.
- **Fixes:**
  - Studio no longer unloads the model a run is about to use (the warm SGLang server was reloaded before every run,
    about a minute per shot).

### Known limits

- Tested on one NVIDIA machine (RTX PRO 6000); the Mac is unchanged.
- The browser journeys (Playwright e2e) were not run (in the backlog).

## 0.1.0-alpha.16 (2026-12-13)

Slow-mo fill (RIFE and GIMM-VFI), Assistant background runs, ACE Music V1 Flash in Create, Export upscale choices, a Storage view and a Music video skill.

### What's new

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

### Known limits

- Assistant background runs were not tried by a user on dev before the release.
- ACE Music V1 Flash is tested on the Mac only; NVIDIA is declared, untested.
- Slow-mo fill and Export's Fast, Sharp and Best upscales are tested on the Mac only.
- The Music video skill was built from one real board; its full run was not repeated before the release.
- The browser journeys (Playwright e2e) were not run (in the backlog).

## 0.1.0-alpha.15 (2026-12-12)

Ideogram 4.6, int8 weights on disk for MiniMax H3 and LTX-2.5, and a Length cap for YuE2.

### What's new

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

### Known limits

- The first real downloads of MiniMax H3 and H3 Image Base and Base · int8 (from the official and helmstudio repos)
  were not tried before the release.
- Long songs is built but was not tried end to end.
- Ideogram 4.6 is tested on the Mac only; it runs int8 at load (no int8 files on disk).
- The browser journeys (Playwright e2e) were not run (moved to the backlog).

## 0.1.0-alpha.14 (2026-12-09)

YuE2 songs, turning a model off, and FLAC and larger audio uploads.

### What's new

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
- **Fixes:** the Mac app's mlx and code runners start again (also in 0.1.0-alpha.13.1); in the Mixer, Regenerate
  items grey per model.

## 0.1.0-alpha.13.1 (2026-12-09)

A fix release.

### Fixed

- **Mac app:** in 0.1.0-alpha.13 the mlx and code runners stopped on start ("No module named resvg_py"): the SVG
  library is now in every runner environment.

## 0.1.0-alpha.13 (2026-12-09)

The Mixer, Image → SVG, and video and any PDF for the Assistant.

### What's new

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

### Known limits

Same as 0.1.0-alpha.12, and:

- Image → SVG and the ACE-Step bases are tested on the Mac only, not on NVIDIA.
- Mixer EQ: no 12 or 48 dB cut slopes yet (alpha.14).
- The browser journeys (Playwright e2e) were not run for this release (the owner's own test run replaced them).
- The Mac app was checked by a short build-and-open only.

## 0.1.0-alpha.12 (2026-12-08)

A redesigned studio, stars on any take, and files for the Assistant.

### What's new

- **Redesign.** Every screen rebuilt to the new design system: the rail, buttons, dialogs, menus, cards, Create,
  Gallery, Magic, Timeline, Pipelines, Settings, Models and the Assistant. Create's kinds as icons, the page never
  scrolls; Settings pages at most 960 px wide with icons in the left panel, their editors open as dialogs; no
  underlined links; the rail answers a click at once.
- **Star anywhere.** A star on every take, clip, block and picker tile and in every right-click menu.
- **The Assistant attaches files:** pictures, audio, text files (txt, md, csv, json, srt, fountain…) and PDF text. A
  provider limit says why ("Claude limit reached · resets 4:30"); a lean 200k token window by default; each screen
  sends only its own tools; the floating Assistant's height drags.
- **Code shots:** an `Effects:` line places sound effects (a gull, waves) as cues; prompt-cache hits count a tenth
  against the token budget; a code take names its prompt in What went in.
- **Magic:** Play shows the transitions as Send bakes them (wipe, fade through black, morph); the player floats while
  the side panel stays open.
- **Timeline Export dialog:** a preview strip (first frame, length, size, fps, ≈ file size), presets as tiles,
  settings as cards, re-encode notes as warning chips. Big exports finish (multipart uploads no longer re-encode).
- **Create:** audio and video inputs named as such; What went in shows a song's lyrics, with Copy; Reuse settings.
- **Upscale** shows each model's peak memory against the budget; a step's run report shows as its stats.
- **Memory gate:** a local LLM server's memory is held only while it runs.
- **Mac app:** its stack serves the studio over https with HTTP/2; **Connect Claude Code** in Settings adds the
  helmstudio MCP server to Claude Code, signed in from the app.
- **`helm mcp`:** upload takes audio (wav, mp3, m4a), `batch_control`, `stop_batch`, `manage_timeline`,
  `delete_timeline`, `star_take`. The Assistant and `helm mcp` can do all of the above.

- Fixed before publish: Create's music stage no longer overlaps on short windows, the Timeline's Export button is never clipped, Gallery's full screen plays audio with its cover and waveform, and no browser focus outline shows anywhere (keyboard focus keeps the app's own ring).

### Known limits

Same as 0.1.0-alpha.11, and:

- The Mac app's https and Connect Claude Code were tested but not walked in a built app yet.
- The browser journeys (Playwright e2e) were not run for this release.
- The Assistant does not attach video yet (alpha.13).
- Code shots: single-line texts (narration) still get credits' Role and Name boxes.

## 0.1.0-alpha.11 (2026-12-07)

Code shots: short films an AI writes as code, rendered frame by frame. And Export settings with presets.

### What's new

- **Code shots.** Pick a style, write a prompt, get a film: titles, credits, maps, explainers, charts. An AI writes the
  page, you check its stills (Fix or Render), then it renders frame by frame at any size up to 4K, up to 60 fps and 20
  minutes. In Create under Video.
  - **16 styles:** Cutline, Brushtale (ink wash), Hand Crank (silent film), Foldstage (3D pop-up book), Tabletop (3D
    toy town), Lampshade (shadow puppets), Leadlight (stained glass), Gougework (woodcut), Blackout (3D noir),
    Facetland (3D low-poly), Deepfield (3D space), Eightfold (pixel art), Routeworn (map journey), Chalkline (chalk),
    Wordbeat (moving text), and Free (any look from the prompt; an Under clip for overlays). A style browser with
    search and moving previews.
  - **Your pictures and clips** as inputs: a photo's subject is restyled and animated, never drawn twice.
  - **Sound:** Off, Music, or Music + effects, made by our own models and mixed under the shot.
  - **Edit and Re-render:** change one line, or re-render from its own code at 0 tokens (new size, fps, length, text).
    Download code from any code take.
  - **Code shots in Magic:** a Code shot on a shot block, with the scene, cast and Look in its brief.
  - **Style packs as plugins:** a folder or .zip in `~/.helm/plugins`, turned on by an admin in Hub › Plugins.
  - Any writer model: an API provider, a local server, or Your Claude subscription. Code shots join model shots by
    stream copy at export.
- **Export settings.** Presets (Match sequence, YouTube 1080p and 4K, Reel 9:16, ProRes master) and chips for codec
  (H.264, H.265, ProRes 422 HQ), size, frame rate, quality, audio, range (whole or in-out) and host; .mp4 or .mov;
  exports up to 32 GB. One screen, no scrolling.
- **Magic Send and Export.** Send to Timeline makes the board's sequence once, then opens it; Export opens the Export
  dialog over the board.
- **Gallery name stacks.** Takes with nearly the same name (shot_01_v2, shot_01_final) stack together; a Names switch
  next to Stack.
- **The Assistant:** a Code shots skill, deletes takes with a card, an OpenAI-compatible preset for any local server,
  and the 30-day cache rate. On Your Claude subscription a tool call is paid once.
- **Timeline:** audio clips on A2 and audio tails past the picture's end (faded at export), empty slots striped,
  long exports no longer fail at the upload, the export dialog groups its reasons.
- **Everywhere:** vertical (9:16) media keeps its shape, dropdowns use the app's own menu, stale files are swept.
- **Mac app** rewritten in TypeScript (no change in use).
- The Assistant and `helm mcp` can do all of the above.

### Known limits

Same as 0.1.0-alpha.10, and:

- Code shots render only on a Mac's code runner (NVIDIA hosts later), not
  in the Windows and Linux `compose.yml` yet; 3D styles need a GPU host.
- After an update, restart the Claude subscription bridge.
- Code shots: single-line texts (narration) get credits' Role and Name boxes; the prompt's "Sound:" line asks only for
  music, not effects.
- The memory gate holds a local LLM server's memory even while it is off.
- The Assistant attaches only pictures (other files: alpha.12).

## 0.1.0-alpha.10 (2026-12-02)

Magic as film pre-production: sheets, storyboard panels and an animatic before the shots.

**Breaking:** Magic boards made before 0.1.0-alpha.10 are removed; their takes stay in the Gallery.

### What's new

- **Magic pre-production.** A board runs like a film: script, breakdown, Look book, character, prop and place sheets,
  storyboard panels (Action, Line, Camera), Play as an animatic, then shots. One Look per board on every picture and
  shot. The Assistant breaks a script down into assets, sheets, frames and panels.
- **Dynamic sheets.** Each sheet's grid fits its subject (Tall, Wide, Flying, Serpent, Tiny; Prop; Place), drawn as one
  picture and cut on its own lines. **Save as layout** keeps your own grid for the next assets of that kind.
- **Freeform assets.** A fourth asset kind with no sheet: pictures from their own prompts, for anything that is not a
  person, object or place, or for your own pictures.
- **Angle pick.** A panel's words pick the sheet view it sends: "from behind" the back, "in profile" the side,
  "close-up" the head, "reverse angle" a place's reverse.
- **MiniMax H3 Turbo 4 for References** (4 steps), the default in Magic and the Assistant; picking a LoRA sets its
  steps.
- **What went in** and **Compare with original** on any take: the prompt, every picture, video and sound sent (a sheet
  cell named), and an A/B wipe against the original. From the Gallery, Create, Magic, the Timeline and batch review.
- **Block dialog without scrolling.** One screen: settings as dropdowns in the top bar, the prompt filling its column,
  references as a grid.
- **Stack by block.** Every take of the same Magic panel or shot is one Gallery stack.
- **The Assistant:** a model chip (model, thinking, context), the model's real window (1M for API providers), cache
  reads counted, and on Your Claude subscription its prompt counted once.
- **Music, sound and voice prompts** follow their makers' official guides; MiniMax Music 3 gets Key and BPM.
- **ACE-Step 1.5 XL sft**: the best-quality ACE-Step model, 50 steps with guidance, about 2.5 times XL turbo's time;
  Steps set themselves (Auto).
- **Longer takes.** Listen hears up to 10 minutes of audio (video stays 2), Revoice takes up to 10 minutes, and
  Qwen3-TTS and ZONOS3 voice-overs up to about 10 minutes (9000 characters). m4a uploads work in every audio input.
- **MP3 or WAV.** Every download of a voice, music or sound take asks MP3 (320 kbps) or WAV.
- **Faster tests:** the full contract suite in about 18 min (was 23).
- **Fixes:** panels no longer draw two of each person or paste sheets together, Redraw takes stay on their panel, open
  dialogs follow the board, a block with no model runs a real one (not Echo), sheets cut as drawn, a name holding a pick
  word no longer fails Run panels, studio starts on a fresh install with no plugins folder, and more.
- The Assistant and `helm mcp` can do all of the above.

### Known limits

Same as 0.1.0-alpha.9, and:

- MiniMax H3 References time estimates run 2 to 2.5 times low.
- Turbo 4 for References has not been run on an NVIDIA GPU yet.
- Sheet box picks ignore time of day.
- Close camera words lose to full-body crops.
- Listen on 10 minutes of audio and 10-minute voice-overs are not timed on the Mac yet.
- ACE-Step XL sft has not been run on an NVIDIA GPU yet.

## 0.1.0-alpha.9 (2026-11-30)

Revoice and Upscale a video take, a calmer Gallery, and an Assistant that drives the whole app.

### What's new

- **Revoice a video take.** Find its speakers and give each a new voice (a character's, a library voice, any audio
  take, or keep), timing kept so the lips still match. From the Gallery, a Magic shot's Sound menu or a Timeline clip.
- **Upscale a video take.** SeedVR2 3B (default) or 7B, to the canvas, 1080p or 2×, with its time and memory shown
  first and the sound kept. From the Gallery, a Magic shot or a Timeline clip. Magic's **Draft, then upscale** makes a
  shot in one run in about half the time; Export can upscale shots first.
- **A calmer Gallery.** Versions stack under their take (×N, a Versions strip), short names, where and when each was
  made, one Filter menu, sound as rows, a header that stays, and new takes appear without a reload.
- **MiniMax H3 References in Magic.** A shot's references: pictures, frames, other shots, voices and dialogue lines.
  Voice lines under 2 s are padded, no longer refused.
- **The Assistant drives the whole app.** Every right-click item, toolbar button and shortcut is its action too; it
  reads a screen's errors whole, looks before it says done, and fixes a Create form's errors itself. Replies are
  short; full screen has Compact and Relaxed.
- **Make views:** characters and props on a white background; a **No reference** switch.
- **Auto does more:** 40 takes and 120 GPU minutes an hour by default (was 8 and 30).
- **Turn off any block, lane or clip:** kept in place, skipped in Play, runs, Send and Export.
- **A video's own sound** shows in Magic and plays; **Detach sound** in Magic and on the Timeline.
- **Your Claude subscription** for your own pipeline steps and session names.
- **The official MiniMax H3 and LTX prompt guides** ship in their packs.
- **Mac app:** the VM's CPUs, memory and disk in Settings (⌘,); renaming in Magic works.
- **Fixes:** Play's sound when the app is opened at another host name, a card's play mark plays, long dialog titles,
  full-screen Expand on more text boxes, the Assistant no longer hangs on "Trying the edits", and more.
- The Assistant and `helm mcp` can do all of the above.

### Known limits

Same as 0.1.0-alpha.6 (the Windows, NVIDIA and Turbo LoRA items are in the backlog), and:

- Revoice and Upscale run on the Mac only for now.
- Revoice's separator (htdemucs) is not on Hugging Face: Models downloads the rest; on a fresh Mac place htdemucs in the models folder by hand (Revoice shows as partly downloaded until then).
- Upscale at 1080p or 2×, and of long takes, is not measured yet: its time and memory estimates err high.
- The first Upscale downloads ComfyUI once.

## 0.1.0-alpha.8 (2026-11-29)

Change a film's size and frame rate after it is made, in Magic and on the Timeline, and fit or retime each shot on
its own.

### What's new

- **Change a Magic board's size and fps after it is made.** The size chip in the board's header opens Canvas:
  presets (9:16 1080 × 1920 among them) or Custom in steps of 8, any frame rate, and the Fit (crop, fit width, fit
  height). Every block keeps its time in seconds. Shots made at the old size are fitted and scaled, with a grey badge
  that says their size ("848 × 480") and **Run again at W × H** in their menu. Big sizes warn when shots may not fit
  a host's memory. It is one edit, with Undo and a line in History.
- **Sequence settings on the Timeline.** The size chip opens the same choices for a sequence, any whole fps from 1 to
  120, and Fit (whole picture, the default, as Export did before), Fill, fit width or fit height. Clips made at
  another size or fps are fitted and retimed in the player and Export, with the same badge and **Re-render at W × H**.
- **Each clip and block fits on its own.** Fit, Fill, Fit width or Fit height for an image or video, and **Slow or
  fast to fill** (0.25× to 4×) to make a take fill its length; audio keeps its pitch. Set it in the Timeline
  inspector, Magic's block dialog or the right-click menu; the player, Send and Export match.
- **Takes show their size and length** in Magic's frame and block dialogs and side panel: a video's size and seconds,
  an image's size, an audio's seconds.
- **Magic remembers each board's zoom** and scroll in this browser.
- **The Mac app's start list stays a compact card** on a large or full-screen window.
- The Assistant and `helm mcp` can do all of the above.

### Known limits

Same as 0.1.0-alpha.6 (the Windows, NVIDIA and Turbo LoRA items moved to 0.1.0-alpha.9), and:

- A shot shown at a bigger size is scaled up, not remade: it is softer until you Run again (or Re-render) at the new
  size.
- A big canvas can make shots too big for a host's memory (long LTX shots most of all); Canvas warns, but does not
  stop it.

## 0.1.0-alpha.7 (2026-11-29)

A short fix release.

### Fixes

- **The Mac app now includes the MiniMax H3 and ZONOS3 programs.** In alpha.6's .dmg those two packs failed with
  "the h3 binary is not built".
- **The Assistant no longer fails to design a voice or run blocks while other runs finish** ("board changed since
  you opened it").

### Known limits

Same as 0.1.0-alpha.6 (the Windows, NVIDIA and Turbo LoRA items moved to 0.1.0-alpha.8).

## 0.1.0-alpha.6 (2026-11-28)

Magic, a board for making a short film; music and sound in Create; audio fades; and an Assistant that watches and
listens.

### What's new

- **Magic, the film-making board.** Its own page in the rail, after Create: lanes in time for the assets
  (characters, props and places with their views), the storyboard, the shots, and voice, music and sound tied to the
  shots. Every block shows a preview and can be run, rerun, stopped, compared, looped or pinned. New board asks the
  size and frame rate (presets or Custom); Add takes a length (5 s, 10 s, Custom) or a take From Gallery. Play
  plays the board from the playhead as a rough cut (storyboard frames where no shot is yet), with full screen.
  **Export** makes the MP4 in one step; Send to Timeline makes a new sequence to cut further. Voice, music and sound
  blocks get a loudness level (Louder, Quieter, a dB slider). Make views uses a real image model (Qwen Image Turbo)
  and says what it makes. Runs say the variant they ran on; Stop runs stops what is going. Magic asks before runs
  only above 10 GPU minutes by default. Failed and out-of-date blocks sit behind one warning icon.
- **Magic's Assistant, with the Magic director skill.** On a board the Assistant plans the film (style, characters
  with views first, props, settings, beats with lengths) and waits for your OK before any GPU time, then makes the
  frames, shots from the frames you like, and the sound. It gives each speaking character a designed voice
  (design_voice, save_voice). The skill is built in and always on. It shows each step live as it works, then its
  answer, then the choices.
- **Music and sound in Create.** Two new kinds: Music (ACE-Step 1.5 and 1.5 XL, MiniMax Music 3 by default) with
  lyrics and sections, and Sound effects (Stable Audio 3 Small-SFX, MMAudio from text or for a video). The kind
  tabs show their orbs; every text box keeps its height, scrolls inside and has Expand.
- **Audio fades, crossfades and ducking.** Fade handles on the waveform of Timeline audio clips and Magic voice,
  music and sound blocks; two touching clips crossfade (a true blend, or a dip with a warning); Duck music dips the
  music under voice (on in Magic). The fades carry to the player, Send and Export; the Assistant and helm mcp set
  them too.
- **The Assistant judges sound and video.** It sees a video as one picture of 12 frames with their times, and reads
  exact facts from ffmpeg (real length, loudness, true peak, silence at each end, an abrupt end, scene cuts),
  measured the first time it asks and then kept. A new **listen** tool asks Qwen3-Omni 30B (on llama.cpp) a
  question about a video or audio take, with the speech written down by Qwen3-ASR; when Qwen3-Omni cannot run (its
  drive unplugged, not downloaded, no room) Qwen2.5-Omni-3B answers and the reply says so. Listen says plainly why
  when it cannot run.
- **Drag the playhead by its line** in Magic and on the Timeline.
- **One-panel rail.** The six tools and the Assistant at the top, Hub, System and Settings at the foot (one Setup
  gear on a short window). The status tile is gone: the logo gets a red dot while a runner or the studio is down,
  and a click opens each part's state. The Assistant's item shows a dot when it has a card or an unread answer.
- **Error states.** A studio-down banner, no runner for a model, a runner lost mid-run with Retry, an unplugged
  drive; the Mac app shows a stopped stack, a port in use, a missing models drive, low disk. While the app
  restarts, the browser shows a "helmstudio is starting" page that retries.
- **Search in long lists.** One search field (/ to search) on sessions, boards, sequences, chats, pipelines, the
  pickers, users and keys; the long lists search on the server.
- **Model folders, several per host.** A Mac folder and an external drive, in priority order; the Models page shows
  each model's disk, each disk's free space, which copy is used, and "not connected" for an unplugged drive.
- **Turbo by default** for image and video (Qwen Image Turbo, MiniMax H3 on the Turbo LoRA at 8 steps).
- **One slider design** across all 19 sliders, and **overlay scrollbars** that show only while an area scrolls.
- **helm mcp additions:** the 12 Magic board tools, design_voice and save_voice, listen, and take facts and frame
  grids in get_take.
- **The code-review refactor:** one message envelope per service, shared helpers, long functions split; about
  2,700 lines fewer.
- Fixes: take cards' text no longer runs into the card edge; the Gallery picker keeps one height while you search;
  the playhead no longer draws over the lane and track names when scrolled sideways; Export with ducking under many
  voice clips; listen hears only the part asked for (up to 120 s).

### Known limits

- Windows is untested (moved to 0.1.0-alpha.7).
- NVIDIA: the runners run from a source checkout on the machine; MiniMax H3 video needs SGLang you install by hand;
  ZONOS3 on NVIDIA is not ready yet; the Turbo LoRA does not run on MiniMax H3 Base fp8 (all moved to
  0.1.0-alpha.7).
- The listen tool runs on the Mac only, and needs llama.cpp (`brew install llama.cpp`) and its models downloaded on
  the Models screen (Qwen3-Omni or Qwen2.5-Omni-3B, and Qwen3-ASR).
- The 3B listen fallback's answers are right but short.
- A take's facts are measured the first time they are asked for: the first ask can wait up to 20 s, or answer
  "being measured; ask again".
- Create's "Use in ›" menu on a take has no "Last / First frame in…" yet.
- The Mac app needs Apple Silicon and is ad-hoc signed (no Developer ID): open it the first time with right-click ›
  Open. Its new error states are not yet seen in a real app run.
- No uninstall tool for the app; delete its folders by hand (docs/guides/mac-app.md).
- A separate NVIDIA machine joining a Mac's stack is set up by hand (deploy/gpu-host/README.md).
- Your Claude subscription runs on the Mac only, and needs Claude Code installed and signed in by you.
- Web search uses unofficial search pages: it can be rate-limited or break.
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.

## 0.1.0-alpha.5 (2026-11-26)

A move-anywhere Assistant, Create settings in popups, Timeline clones and our own right-click menus.

### What's new

- **Move the Assistant.** Drag its pill or header to float the drawer anywhere; Dock (or a double-click) puts it
  back at the right edge. Remembered per user in this browser. Close stays on screen while a chip shows, and a
  page's side form minimizes the docked drawer.
- **Create settings in popups.** Each chip under the prompt (model · precision, Run on, size, length · fps, audio)
  opens a small popup for just that setting; the sliders button opens all the settings on the right, open by
  default. Create offers only the variants a live host has.
- **Timeline.** A **Clone** button in the Sequences dialog copies a sequence with all its clips, markers, cast and
  look, using the same takes. An untitled sequence is named from its shots' prompts, like Create's sessions; a name
  you typed is kept. The sliders button in the tracks tool bar opens and closes the side panel. New shot has a ×,
  and **+ New sequence** in the Sequences dialog works again.
- **Our own right-click menus, app-wide.** Timeline, Gallery, Create, the Graph view and Pipelines, Assistant chat,
  Models, the LoRA, voice and element libraries, Hub and System lists, with shortcuts shown. Text fields get Cut,
  Copy, Paste, Select all and Insert @… (spelling in the Mac app). Shift + right-click keeps the browser's menu.
- **Host memory, Automatic or Custom.** System › Hosts picks the memory reserve: Automatic uses the Mac's GPU limit
  (`iogpu.wired_limit_mb`) when it is set, Custom keeps your own number.
- **The Mac app window never scrolls;** only the panels inside it do.

### Known limits

- Windows is untested.
- NVIDIA: ZONOS3 on NVIDIA is not ready yet, and MiniMax H3 video needs SGLang you install by hand; both move to
  0.1.0-alpha.6. The Turbo LoRA does not run on MiniMax H3 Base fp8.
- Create's "Use in ›" menu on a take has no "Last / First frame in…" yet.
- Shift+F10 in a text field opens the menu at the field's corner, not at the cursor.
- The Mac app needs Apple Silicon and is ad-hoc signed (no Developer ID): open it the first time with right-click ›
  Open. From 0.1.0-alpha.1 it is one manual `.dmg` replace.
- No uninstall tool for the app; delete its folders by hand (docs/guides/mac-app.md).
- A separate NVIDIA machine joining a Mac's stack is set up by hand (deploy/gpu-host/README.md).
- Your Claude subscription runs on the Mac only, and needs Claude Code installed and signed in by you.
- Web search uses unofficial search pages: it can be rate-limited or break.
- The Assistant sees a video as its poster frame only (use the frames tool to look closer).
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.

## 0.1.0-alpha.4 (2026-11-25)

The Assistant gets its own place, and helmstudio installs on Windows and Linux with Docker.

### What's new

- **Hub and System.** Admins get two rail items. **Hub** holds everything AI: Assistant, In pipelines, Providers and
  Plugins. **System** holds Users, Hosts and API keys. The old Admin and Plugins items are gone (`/admin` opens
  System).
- **The Assistant for everyone.** It opens from the Assistant drawer. The first launch opens it with a setup message
  and a button; setup is one flow: pick who answers, the key, the model.
- **The pipelines default model.** Hub › In pipelines sets the model a pipeline's AI step uses on Auto (Local LLM, a
  provider model, or the same as the Assistant), next to Session names.
- **Your Claude subscription, no key to paste.** Add as provider takes the bridge's key from the Mac by itself.
- **Windows and Linux with Docker.** Each release has one `compose.yml`: `docker compose up -d --wait` with
  `HELMSTUDIO_ADMIN_EMAIL` and `HELMSTUDIO_ADMIN_PASSWORD` on the first start, then http://localhost:8300. The first
  start makes the secrets and the admin; no install script. With an NVIDIA card the runners run on the machine itself on your own
  driver (no CUDA image; `make runners-nvidia`, docs/guides/nvidia-linux.md). The images are
  built on GitHub for Intel/AMD and Apple Silicon (linux/amd64 and linux/arm64).
- **The Mac app as before.** The `.dmg` is now built on GitHub too; from 0.1.0-alpha.2 it updates itself.

### Known limits

- Windows is untested.
- GPU generation on Windows and Linux needs an NVIDIA card with its driver, uv and ffmpeg on the machine (the runners
  run there, from the source checkout); MiniMax H3 video needs SGLang installed by you; ZONOS3 on NVIDIA is not ready
  yet. The Turbo LoRA does not run on MiniMax H3 Base fp8.
- The Mac app needs Apple Silicon and is ad-hoc signed (no Developer ID): open it the first time with right-click ›
  Open. From 0.1.0-alpha.1 it is one manual `.dmg` replace.
- No uninstall tool for the app; delete its folders by hand (docs/guides/mac-app.md).
- A separate NVIDIA machine joining a Mac's stack is set up by hand (deploy/gpu-host/README.md).
- Your Claude subscription runs on the Mac only, and needs Claude Code installed and signed in by you.
- Web search uses unofficial search pages: it can be rate-limited or break.
- The Assistant sees a video as its poster frame only (use the frames tool to look closer).
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.

## 0.1.0-alpha.3 (2026-11-25)

A small alpha: an optional way to use your own Claude plan, and fixes to the AI agents and Plugins pages.

### What's new

- **Your Claude subscription.** An optional personal plugin in Admin › Plugins, off by default. Turned on, it runs
  your own Claude Code on the Mac (you install it and sign in yourself) and adds a model provider only you can use.
  helmstudio never handles your Claude login. Its disclaimer: "Personal use only. Runs your own Claude login and
  plan, for you only. Never shared with other accounts." If Claude Code is missing or signed out it says Couldn't
  start · Install Claude Code and sign in, with Try again.
- **AI agents loads at once.** The table no longer waits on the plugins list. A job whose saved provider is off says
  "<Provider> is off · Edit to pick another".
- **Plugins that need you.** A plugin waiting on you (for example, to sign in) no longer says "Trying again in
  1 min."; only a plugin the runner retries by itself does.

### Known limits

- The Mac app needs Apple Silicon and is ad-hoc signed (no Developer ID): open it the first time with right-click ›
  Open. From 0.1.0-alpha.2 it updates itself; from 0.1.0-alpha.1 it is one manual `.dmg` replace.
- The released images are linux/arm64 only. On an x86 Linux host, build them from source (`make prod`).
- No uninstall tool for the app; delete its folders by hand (docs/guides/mac-app.md).
- NVIDIA hosts are set up by hand (deploy/gpu-host/README.md).
- Your Claude subscription runs on the Mac only, and needs Claude Code installed and signed in by you.
- Web search uses unofficial search pages: it can be rate-limited or break.
- The Assistant sees a video as its poster frame only (use the frames tool to look closer).
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.

## 0.1.0-alpha.2 (2026-11-25)

The second alpha: a much more capable Assistant, plugins, media tools, and a Mac app that updates itself. Expect
rough edges and breaking changes between releases.

### What you can do now

- **Assistant, bigger and smaller.** Expand it to full screen, or minimize it to a small bar while you work.
- **Auto mode.** A per-chat switch: the Assistant runs safe local generations and safe saves (voice, element, look,
  preset, star, rename, add to timeline) without asking, within caps per hour an admin sets in Admin › AI agents.
  It still asks before deletes, overwrites, anything sent off your machines and very large runs. Every auto step
  shows in the chat with Stop and Undo.
- **It sees images.** Attach or paste an image, or type `@` to pick a Gallery take, an upload, an element or a skill.
  A model with vision looks at it directly (a text-only model falls back to Look at), and it checks the takes it
  makes against your ask. Video goes to it as its poster frame.
- **Media in answers.** Takes, uploads and files show inline as images, playable video and audio, with Open and
  Use in…; ids show as chips with a thumbnail, never raw.
- **Pick-one cards.** When it offers choices, they are buttons that send your pick; when the next shot is unclear it
  asks this way instead of guessing.
- **Shot lists that stick.** When you plan a film it saves the shot list in Memory › Projects and reads it from any
  screen and any chat; it can mirror it on the Timeline.
- **Better answers.** Lists, bold, code blocks with Copy; Copy and Retry on answers; clickable Timeline timecodes;
  long answers clamped with More; plans as a checklist; earlier turns fold into one summary line, and each reply
  folds with one chevron (the latest always in full); a counting
  "Working… N s"; Stop works at once, even while it is thinking. Errors are in plain words, with Details.
- **Memory in plain words.** No JSON or ids in what it remembers; the Memory lists use the full width.
- **Longer chats.** The chat window fits the model's real limit and folds the oldest part into a summary instead of
  dropping it; prompt caching for DeepSeek, OpenAI and Anthropic, with the hit rate in Admin › AI agents.
- **Model guides.** Each model pack carries a guide for the Assistant (what the model is good at, the settings that
  matter, times, pitfalls) and named recipes (fast draft, final, …). The Assistant reads the guide when it works
  with that model.
- **Voice workflows.** Switching to a voice workflow keeps your last script, never the picture prompt; the
  Assistant writes the spoken line or a dialogue script itself.
- **Plugins.** Admin › Plugins lists plugins, shows whether they run, their permissions and disclaimer. Two kinds in
  this first version: model providers and Assistant tools. Drop a folder or `.zip` into `~/.helm/plugins/` to add
  one without an app update; each is off until you turn it on. A plugin with its own server (web search) starts
  itself on the Mac when you turn it on, and again whenever the runners start; the page shows Starting…, Running or
  Couldn't start with the reason.
- **Skills.** Text plugins that teach the Assistant a craft, read in when your ask fits or on `@<skill>`. Built in:
  Animator and Cinematic filmmaker (an end-to-end film pipeline).
- **Media tools.** Images: crop, resize, rotate, flip, convert, extend the canvas. Video: trim, a frame as an image,
  speed, mute or replace the audio, and frames pulled at set times or scene changes for the Assistant to look at.
  Audio: trim, volume, join. Each makes a new take (the original stays) with Undo, from the Assistant or the
  Gallery's Edit. They run in the stack's own `media-tools` container: nothing to install.
- **Web search.** A plugin that gives the Assistant a `web_search` tool with no key (DuckDuckGo, then Bing, Google
  or Yahoo when one refuses). It asks first, since it sends your words off the machine.
- **Render time.** A small clock with the time each take took, in Create, the Gallery and the Timeline (with the
  sequence total).
- **Gallery.** Double-click opens a take's full preview; thousands of takes stay fast (only the rows near the screen
  are drawn), in the Create picker too.
- **Create.** Fields keep an even grid when the row wraps.
- **Sound tiles.** One speech-like waveform for every sound.

### The Mac app

- **Updates itself.** It checks GitHub's releases at start, every 24 h and on **Check for updates…**, shows **Update
  to <version>**, downloads only when you press **Install**, checks the SHA256, then swaps itself and opens again.
- The first open of a new version pulls its images with real progress (MB or GB of the total), refreshes the runners
  and removes the old version's images once it runs.
- The first-open images step says which size is which: "0.6 GB download · 2.5 GB on disk".

### Known limits

- The Mac app needs Apple Silicon and is ad-hoc signed (no Developer ID): open it the first time with right-click ›
  Open. Updating from 0.1.0-alpha.1 is one manual `.dmg` replace; from this version on, the app updates itself.
- The released images are linux/arm64 only. On an x86 Linux host, build them from source (`make prod`).
- No uninstall tool for the app; delete its folders by hand (docs/guides/mac-app.md).
- NVIDIA hosts are set up by hand (deploy/gpu-host/README.md).
- Web search uses unofficial search pages: it can be rate-limited or break.
- The Assistant sees a video as its poster frame only (use the frames tool to look closer).
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.

## 0.1.0-alpha.1 (2026-11-24)

The first public alpha. Expect rough edges and breaking changes between releases.

### What you can do

- Create images, video and voice with open-weight models on your own Mac (MLX, PyTorch MPS) and NVIDIA machines.
  Call characters and places by name with `@`, and set a look (film, camera, colour, lighting) once.
- Work with the Assistant: it fills the form, wires the graph, places clips, asks before it uses the GPU, and each
  step has its own Undo.
- See every workflow two ways: a Studio form or a Graph of typed steps on a node canvas; editing one edits the other.
- Run pipelines over a list while you are away; agent nodes judge each take against a checklist, retry, and learn
  from the takes you keep.
- Keep every take in the Gallery with the exact settings and inputs that made it.
- Cut on the Timeline (trim, blade, ripple, direct new shots in place) and export an MP4.
- Manage models per machine: download weights, pick variants, add add-ons, upload LoRAs to a shared library.
  Remote models (OpenAI, Anthropic, DeepSeek and others) with your own keys.
- Use it from Claude: `helm mcp` gives MCP clients the Assistant's tools.
- Host it for a team: self-hosted, multi-user, each person sees only their own work.

### The Mac app (prototype)

- `helmstudio.dmg` on the GitHub release: the whole studio on one Mac, the services in a small VM of the app's own,
  the runners on the Mac's GPU, a menu-bar item. No Docker or OrbStack needed: the images are downloaded from
  GitHub's registry on first open.

### Known limits

- The Mac app needs Apple Silicon.
- The app is ad-hoc signed (no Developer ID): open it the first time with right-click › Open.
- No uninstall tool and no auto-update for the app; delete its folders by hand (docs/guides/mac-app.md).
- NVIDIA hosts are set up by hand (deploy/gpu-host/README.md).
- An Assistant steer is kept only in memory: if pipelines restarts mid-answer, it becomes the next message.
- Models are downloaded separately (on the Models screen) and keep their own licences; no weights ship with
  helmstudio.
