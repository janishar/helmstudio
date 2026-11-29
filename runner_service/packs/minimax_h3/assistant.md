# MiniMax H3: what the Assistant should know

## Card

MiniMax H3 (33B) makes video clips with stereo sound, up to about 15 s at 24 fps. Modes: Text to video, Image to
video (a First frame and / or a Last frame) and References (up to 9 images, 3 videos and 3 sounds named in the
prompt). Pick it over LTX-2.5 for higher quality, for keeping characters and places from reference images, for
landing a move exactly between two frames, and for dialogue in 11 languages. It is slow: about 5-6 minutes for a
5 s take at 864 x 480 on a Mac (Fast preset); Default and Reference take longer. Draft with the Draft preset first.

## Good at / weak at

Tags: [pack] = this pack's files, [card] = MiniMax's model card and prompt guides, [takes] = the owner's takes (none
read yet: the Gallery was not readable, so there are no [takes] claims).

Good at:
- Video with native stereo sound (32 kHz) in one pass. [pack] [card]
- References: up to 9 images, 3 videos (2-15 s each, 15 s in all) and 3 sounds (2-15 s each, 15 s in all), 12 files
  in all; it keeps people, objects, places and styles from them. [pack] [card]
- First-and-last-frame animation: a continuous move from one frame to the other. [pack] [card]
- Dialogue in 11 languages (Arabic, Chinese, English, French, German, Italian, Japanese, Korean, Portuguese,
  Russian, Spanish), with speaker voices and timing written in the prompt. [card]
- Multi-shot clips with timed cuts inside one generation. [card]
- Many aspect ratios: 21:9, 16:9, 4:3, 1:1, 3:4, 9:16 and others. [card]
- Turbo LoRA: 8 steps near the 50-step look on a Mac (measured sharper than the Fast preset: 59 against 39 at
  864 x 480 x 124). [pack]
- Text to video repeats bit for bit with the same seed and settings. [pack]

Weak at:
- Slow: about 24-29 s per step at 864 x 480 x 124 on an M5 Pro, plus about 104 s of silent video decoding. [pack]
- Image to video and References do not always repeat exactly: the same seed can differ slightly. [pack]
- Locally there is no Context-IR (MiniMax's hosted prompt rewriter, which the card calls critical to quality) and no
  2K regenerate step: write the structured prompt yourself; the largest canvas here is 1344 x 768. [card] [pack]
- No audio switch: the clip always has sound (mute it on the Timeline). [pack: plugins/cinematic-filmmaker]
- No looks tiles: repeat the look's words in the prompt. [pack: plugins/cinematic-filmmaker]
- Only M5 Macs are validated; another Mac takes an untested bf16 path (~36 GB transformer). [pack]
- Token reduction can shift the composition; low Render sizes lose fine detail. [pack]

## Modes and tasks

Workflows (id, title):
- `minimax-h3-text-to-video`, "MiniMax H3 Text to video": prompt only (T2VA, the FL2VA weights). [pack]
- `minimax-h3-image-to-video`, "MiniMax H3 Image to video" (action Animate): `first.image` and optional
  `last.image` (FL2VA). First only: start from it; both: land on the last. [pack] [card]
- `minimax-h3-references`, "MiniMax H3 References": `generate.refs`, `generate.videos`, `generate.audios` (Ref2VA
  weights). [pack]
- In Magic both are video models: "MiniMax H3" (first and last frame) and "MiniMax H3 References" (a block's
  request.refs: pictures, other shots' video takes, voice, music or sound takes, each sent by its take's kind and
  read from its first 15 s). Tags are numbered per kind in the refs' order; an @asset among them reads
  "Mara <Picture 1>". From API 1.120 a character's voice is a sound too: `{asset, part: voice}` (the asset's voice
  clip) and `{block, part: turn, turn: N}` (line N of a dialogue, 0-based). [pack]

How to choose:
- The mode follows the inputs: any reference row switches to Ref2VA; references never go with a first or last
  frame. [pack]
- A character or place must match closely, or two characters share a shot: References with the elements' images.
  [pack]
- A move must end on an exact frame: Image to video with First and Last frame. [pack]
- A sound must drive the clip (a voice, a beat): References with `<Audio n>`; it also needs an image or video
  reference. [pack]
- Speed and keyframes at set times, retake or extend: use LTX instead. [pack]

## Settings that matter

- `model.variant`: base (Mac; int8 transformer on M5) or base-fp8 (NVIDIA, SGLang). [pack]
- `canvas.width` / `canvas.height`: 256-1344, step 32, at most 1,032,192 pixels in all (1344 x 768). Default
  864 x 480 (16:9). The card's base resolution is 768 on the short side. Larger is much slower. [pack] [card]
- `duration.frames`: 5-362 on the 5 + 17k grid at 24 fps: 56 (about 2.3 s), 73 (3 s), 90 (3.75 s), 124 (about 5 s,
  default), 362 (about 15 s). The card's range is 4-15 s. `duration.fps` is 24 only. [pack] [card]
- `generate.steps`: 2-50 (template 20). 4 a draft, 20 normal, 50 reference quality; 8 with the Turbo LoRA. Time
  grows linearly with steps; memory does not. [pack]
- `generate.lora`: none | turbo. Turbo needs the Turbo LoRA add-on (References: the Turbo Ref LoRA add-on); use 8
  steps; adds about 4.5 GB on a Mac; strength fixed at 1. [pack]
- Mac only (Base), the Advanced section [pack]:
  - `generate.layers`: 35-50 (50 exact, 45 fast, 40 aggressive); fewer is faster and holds less memory.
  - `generate.reuse`: 1-3 (1 every step fresh, 2 fast, 3 aggressive). At 7 steps or fewer, reuse above 1 leaves very
    few fresh passes (a warning).
  - `generate.core_reuse`: 1-6, only with reuse 1 (4 fast, 6 a rough preview).
  - `generate.render`: Full | 75% | 62.5%: renders smaller and scales up; faster, softer. Needs a canvas that has a
    smaller size of the same shape (864 x 480 drops to 576 x 320 for both; 832 x 480 has none: use Full).
  - `generate.token_reduction`: about 25 % faster, can shift the composition; refused with layers 40 or fewer and
    reuse 3 (colour ringing) and when h3 renders 256 x 256.
- NVIDIA only (Base fp8): `generate.quality` lossless | exact (exact is bit-identical and slower);
  `generate.flow_shift` 1-20 (12), `generate.audio_flow_shift` 1-10 (3). Leave the shifts at the model's values
  unless asked; their effect is not measured here. [pack]
- References: `generate.refs` up to 9 images (`<Picture n>`); `generate.videos` up to 3 {video 2-15 s with in / out,
  sound keep | silent | replace, soundtrack for replace} (`<Video n>`); `generate.audios` up to 3 (`<Audio n>`). A
  video whose sound is used needs a part of at least 56 frames (about 2.34 s) and a clip of at least 56 frames.
  [pack]

## Prompt style

- MiniMax's guides use a structured prompt; follow it, since no Context-IR rewrites prompts here. [card]
- Text and image to video: three parts after any instruction line [card]:
  - `integrated_multimodal_description`: the timeline of picture, actions, shots, speech and sound in the scene.
  - `overall_soundscape`: 1-4 English sentences of ambience, physical sounds, breathing; no dialogue. N/A only for
    total silence.
  - `non_diegetic_music`: 1-3 sentences on instruments, tempo, rhythm, dynamics (no mood words), or N/A.
- Open Shot 1 with a visual style (live-action, cinematic, 3D CG, claymation, watercolor). [card]
- Shots: Shot 1 has no time; later cuts as `[Shot 2] At 00:03.500,` with times rising inside the clip. Use a cut
  only for new information; small reframes are camera moves. [card]
- Camera: move type (push in, pull out, pan, truck, tilt, pedestal, arc, tracking, static, shake, POV, roll, zoom),
  with `small` / `large` amplitude and `slow` / `fast` speed only when not medium / normal; write it into the
  sentence. [card]
- Dialogue: speaker ids `(S1)`, `(S2)` in speaking order; with no voice clip (Text and Image to video, or a speaker
  with no voice yet) describe the voice on first appearance; on References a speaker with a clip is bound to it
  instead (below). Only the language tag and the exact words inside the tag: `<d>[English] Where were you?</d>`. Voiceover: "says in an off-screen voiceover" and the
  on-screen lips stay closed. `<scenetrans>` for speech across a cut, `<cutoff>` for speech cut at the end. [card]
- On-screen text: in English double quotes, verbatim. [card]
- First and last frame: one continuous move from the first frame to the last, one shot unless asked; keep identity,
  clothes and layout of the frames. [card]

## Base prompt (text, image, first and last frame)

The base guide's format (owner, 2026-11-29: "adopt the official format for our assistant prompt drafts") [card]:
- Line 1, the instruction, then one blank line (none for text to video):
  - first frame only (I2VA): `For the target video, at 0.00 seconds into the target video, <Picture 1> (from
    [Shot 1]) is fully referenced.`
  - first and last (FL2VA): `How the reference pictures align with the target video — Picture 1 (from Shot 1)
    aligns with the 0.00-second mark of the target video; Picture 2 (from Shot N) aligns with the S.SS-second mark
    of the target video.`
  - last only (L2VA): `How the reference pictures align with the target video — <Picture 1> (from [Shot N]) aligns
    with the S.SS-second mark of the target video.`
  N is the last shot, S.SS the clip's seconds with two decimals (124 frames: 5.17).
- Then the three fields, each on its own line: `integrated_multimodal_description: [Shot 1] ...`,
  `overall_soundscape: ...`, `non_diegetic_music: ...` (N/A when none).
- The path: from the first frame forward (I2VA); first state, the changes, then the last frame's state (FL2VA);
  a plausible earlier state landing on the last frame (L2VA).

A short example (first frame only, about 5 s):

```text
For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.

integrated_multimodal_description: [Shot 1] 2D cartoon, the old shepherd in <Picture 1> stands in the sunrise
meadow beside his flock, leaning on his crook. The camera pushes in with small amplitude at slow speed as the old
shepherd with a warm, slightly gravelly voice (S1) raises a hand and calls: <d>[English] Good morning, my lovely
flock!</d> He closes his mouth and smiles as a small lamb bounces out of the flock toward him.

overall_soundscape: A soft meadow breeze, distant sheep bleats and the light thud of the lamb's hooves.

non_diegetic_music: N/A
```
- References: the composer inserts `<Picture n>`, `<Video n>`, `<Audio n>`; numbering is per kind. [pack] Write
  the ref guide's six sections (below), not free prose. [card]
- Use the same `<Picture n>` / `@element` words in every shot of a character. [pack: plugins]

## References prompt (minimax-h3-references)

The ref guide's six sections, in this order, in English (only `<d>` lines keep their language) [card]:
- `subject_definitions`: one line per item. `<Subject N>` for what appears, citing its files ("<Subject 1> is Tom,
  the old shepherd in <Picture 2>, ..."); a standalone `<Picture N>` only for a frame anchor ("<Picture 1> is the
  first frame of [Shot 1], ..."); a voice: `<Audio N> is the voice-timbre reference for <Subject M> (Sx).`
- `summary`: one paragraph starting with the task types, joined by ` + `: `[keyframe completion]` (a picture is a
  frame), `[reference generation]`, `[audio reference]` (only a voice's timbre is used), `[audio reuse]` (the sound
  itself is kept). No new labels here.
- `retention_analysis`: one line per label. Pictures and subjects: `<Subject 1> (appears in [Shot 1]):
  fully_preserved - ...` (or partially_preserved, attribute_transfer, weak_reference); a voice: `<Audio 1>:
  reference - ...` (timbre only, its words not copied). No `(Sx)` here.
- `detailed_description`: one or two style sentences, then `[Shot 1] ...`, `[Shot 2] At 00:03.000, ...`; each
  subject described at its first appearance; a speaker as `<Subject 1> (S1)`, in "the voice timbre referenced from
  <Audio 1>", then `<d>[English] ...</d>`. 350-500 words for a generation; a dialogue fits its whole spoken timeline
  first.
- `overall_soundscape`: ambience and physical sounds, no dialogue; `non_diegetic_music`: the score, or N/A.

Voices: when a character speaks and has a voice clip, send it as an `<Audio n>` reference and bind it as above:
the asset's voice (`{asset, part: voice}`), a dialogue line already made (`{block, part: turn, turn: N}`, 0-based),
or a voice block's take (`{block, part: take}`). Never describe a designed voice in words instead; describe a voice
in words only when it has no clip. `(Sx)` follow who speaks first in this shot. A clip under 2 s is padded. [pack]
[card]

A short example (shot 1: frame f1 first, then Tom's and Pip's pictures and voices; refs [{block: f1, part: take},
{asset: tom}, {asset: pip}, {asset: tom, part: voice}, {asset: pip, part: voice}]; a real one runs 350-500 words):

```text
subject_definitions:
<Picture 1> is the first frame of [Shot 1], a wide meadow at sunrise with Tom and his flock.
<Subject 1> is Tom, the old shepherd in <Picture 2>, with a white beard, a brown wool cap and a wooden crook.
<Subject 2> is Pip, the small white lamb in <Picture 3>, with a black face and a pink ribbon.
<Audio 1> is the voice-timbre reference for <Subject 1> (S1).
<Audio 2> is the voice-timbre reference for <Subject 2> (S2).

summary:
[keyframe completion + reference generation + audio reference] The shot begins from <Picture 1>; <Subject 1> greets
his flock and <Subject 2> answers, in the voice timbres of <Audio 1> and <Audio 2>.

retention_analysis:
<Picture 1> ([Shot 1] first frame): fully_preserved - the meadow, the flock and their layout are kept.
<Subject 1> (appears in [Shot 1]): fully_preserved - Tom's beard, cap and crook are kept.
<Subject 2> (appears in [Shot 1]): fully_preserved - Pip's black face and pink ribbon are kept.
<Audio 1>: reference - Tom's line follows its voice timbre without copying its words.
<Audio 2>: reference - Pip's line follows its voice timbre without copying its words.

detailed_description:
The target video is a bright 2D cartoon with flat colours and soft morning light.
[Shot 1] The shot begins from <Picture 1>. <Subject 1> (S1) stands at the left, leaning on his crook, and the
camera pushes in with small amplitude at slow speed as he raises a hand and, in the warm voice timbre referenced
from <Audio 1>, calls, <d>[English] Good morning, my lovely flock!</d> He closes his mouth and smiles. <Subject 2>
(S2) leaps out of the flock at the right, lands with a bounce and, in the high voice timbre referenced from
<Audio 2>, answers, <d>[English] Baa! Hello, Tom!</d>

overall_soundscape:
A soft meadow breeze, distant sheep bleats and the light thud of Pip's landing.

non_diegetic_music:
N/A
```

## Speed and memory

Mac (M5 Pro 64 GB, int8, measured) [pack]:
- 864 x 480 x 124: about 24-29 s per step, video decode about 104 s, encode about 12 s; 6 steps took 303 s.
  Fast preset (20 steps, 45 layers, reuse 2, token reduction): 317-345 s. Turbo (8 steps): 413-420 s.
- 1344 x 768 x 124: about 130 s per step, decode about 282 s (4 steps: 846 s). 1344 x 768 x 243: about 500 s per
  step, decode about 560 s. A 15 s 768p clip is likely over 1.5 hours at 6 steps, much longer at 20 (not run).
- References 512 x 512 x 62, one image: Turbo 128 s, Base 50 steps 490 s.
- Peak (the h3 process): 18.5 GB at 512 x 512 x 22, 20.7 at 864 x 480 x 124, 24.2 at 1344 x 768 x 124, 30.3 at
  1344 x 768 x 243. The plan budgets 24 + 0.05 x MP x frames GB (+4.5 with Turbo; a video reference counts as about
  1 MP of frames). Steps do not change memory.
- Each run reads about 118 GB from disk unless the page cache holds the shards.

NVIDIA (RTX PRO 6000 96 GB, Base fp8, 864 x 480 x 124, including the server start) [pack]: 8 steps 77 s, 20 steps
97 s, Turbo 8 steps 117 s; References with Turbo 206 s; GPU peak 32-37 GB. Base fp8 is already clean at 8 steps
without the LoRA. Host RAM peak and per-step times: not known yet.

## Pitfalls
- A finished shot whose picture is right but a voice is wrong: revoice the take (find_speakers, then revoice), do not run the shot again. [Revoice]

- References and first / last frames cannot be mixed. Audio references need an image or video reference. [pack]
- At most 12 references, and all reference sound together at most 15 s with at most 3 sound inputs. [pack]
- A video reference with Sound keep or replace needs at least about 2.34 s (56 frames) in its part. [pack]
- `<Audio n>` numbers audio rows first, then videos whose sound is kept. [pack]
- Render 75% / 62.5% is refused on a canvas with no smaller same-shape size (for example 832 x 480). [pack]
- Token reduction with 40 layers or fewer and reuse 3 gives colour ringing (refused). [pack]
- Reuse 2 or 3 with 7 steps or fewer barely helps (h3 warns); Draft uses reuse 1. [pack]
- Image to video and References may differ slightly on a re-run with the same seed; Text to video repeats. A macOS
  update can change bits. [pack]
- Long runs hold the host; the video decode prints no progress for minutes. [pack]
- Turbo on References uses the Turbo Ref LoRA (another add-on). On NVIDIA, Turbo leaves out the LoRA's AdaLN part,
  and saves little time there. [pack]
- Licence: MiniMax H3 Community License; users in the USA, EU, UK and South Korea must apply through a form. [card]

## Recipes

The exact values are the recipes sent with this guide (model.yaml `recipes`); set each param with change. When to use each:

- draft, fast, turbo (the Turbo LoRA add-on), default, reference: the presets; quick-preview (62.5% render).
- film-shot (References or first-last), cartoon-shot, portrait (9:16), long-clip (about 15 s).
- Not settings: a talking character is References with the character's image and the character's voice as
  `<Audio 1>` (its voice clip or a line already made; up to 15 s, padded under 2 s), bound in subject_definitions,
  dialogue in `<d>[English] ...</d>` [pack] [card].

## Sources

- runner_service/packs/minimax_h3/model.yaml, GOTCHAS.md, workflows/1-3 JSON.
- docs/reference-notes/minimax-h3.md; pipelines_service/assistant_knowledge.md.
- plugins/cinematic-filmmaker/SKILL.md, plugins/animator/SKILL.md and their plugin.json recipes.
- Model card: https://huggingface.co/MiniMaxAI/MiniMax-H3 (pinned revision 1cc7549f2cf0af8ff2f09b24f3c57303c8aa6317;
  read at main, 2026-11-25).
- Prompt guides: https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md and
  https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md
- Turbo LoRA: https://huggingface.co/lightx2v/Minimax-h3-Turbo (not read; facts from the pack).
