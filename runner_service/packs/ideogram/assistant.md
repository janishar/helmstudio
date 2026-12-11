# Ideogram 4.6: assistant guide

## Card

Ideogram 4.6 (workflow `ideogram-4-6`) makes stills from text and edits or combines up to 8 reference images (any
reference makes the run an edit). Strong at text inside the picture: quote the exact words. 12 steps, or 8 / 4 with
the TurboTime add-on; no CFG or negative prompt. Best with a JSON caption (`encode.caption`); plain sentences work. Palette (up to 16 colours) on text to image
only. Edits keep image 1's size and restore what did not change (snapback; off for restyles). About 75 s and 17 GB a
1 MP run on a 64 GB Mac (int8). Enhance writes the JSON caption on the host: 1-4 min more. Non-commercial licence.

## Good at

Tags: [docs] = the makers' prompting and inference guides, [sp] = their magic prompt's system prompts, [pack] = this
pack's files, tests and measured runs (Sources).

- Text in the picture: write it in double quotes, exactly as it should read [docs]. The pack's runs spelled
  "HELMSTUDIO" and changed it to "IDEOGRAM" in an edit [pack].
- Layout: a JSON caption places each element with a box and describes it on its own [docs].
- Colour palettes: the image's dominant colours from up to 16 hex colours, 5 more per element [docs].
- Edits by position: "put the hat from image 2 on the fox in image 1" [docs] [pack]; one-sentence edits work, an
  instruction caption works better [docs].
- Edits keep what was not asked to change: snapback puts back the unchanged pixels of image 1 (92.9 % of pixels
  exactly in the pack's text edit) [docs] [pack].

## Weak at, or not known

- A palette does nothing on an edit (measured): the Palette field is hidden with references, and a palette with references or an @element is refused [pack]. For a colour
  change in an edit, write it as a style change ("from brushed steel to pale oak") [docs].
- More references are slower: about 1.5 min with one, 5 min with eight at 1 MP each [pack].
- No transparency (references lose alpha), no LoRAs, no looks tiles, no Ask workflow [pack].
- The local magic prompt is not Ideogram.ai's hosted one: results differ from the hosted product [docs].

## Modes and tasks

- Workflow `ideogram-4-6` ("Ideogram 4.6"): text to image when `encode.refs` is empty; an edit when it holds 1 to 8
  images [pack]. The mode is not a setting.
- Enhance (`enhance.bypass` false; needs the Magic prompt add-on on the host): Ideogram's own magic prompt (their
  LoRA on the text encoder, run on the host; nothing is sent out) [docs] [pack]. Text to image: two calls, a brief then
  the JSON caption, and on an auto canvas it picks the aspect [docs] [pack]. Edit: one call that sees the references
  and writes the instruction caption [docs]. Its output is sampled: another seed, another caption [docs].
- No hosted magic prompt and no Hive safety filter: both send data out [pack].

## Settings that matter

- `canvas.mode`: `auto` | `fixed`; `canvas.width`, `canvas.height`: 256 to 8192, step 16, default 1024 x 1024
  [pack]. At most 4096 x 4096 pixels and 6:1 [docs]. auto with references: image 1's own size; without: width x height
  [docs] [pack].
- `encode.refs`: 0 to 8 images, named image 1, image 2 ... in order [docs] [pack]. Each side at least 256 px [docs];
  together at most 20,480 reference tokens (32 x 32 px each, 20 MP): the pack scales them down alike to fit [pack].
- `encode.palette`: up to 16 rows `{hex: "#RRGGBB"}`, upper-cased [docs] [pack]. A plain prompt is wrapped into a
  minimal JSON caption with the palette; a JSON prompt gets it as `style_description.color_palette` [pack].
- `decode.snapback`: on by default with references [docs]. Off for subtle restyles and whole-picture changes [docs].
- `decode.mode`: `chunked` (default: the official pixels, 19 GB at 2K, 32 GB at 4K) | `full` (the official decode,
  58 GB at 2K; refused over 2048 x 2048) | `tiled` (7 GB at any size, a slight colour shift between tiles) [pack].
- `sample.steps`: `"12"` (default, the official preset) | `"8"` | `"4"`: the community TurboTime LoRA (an add-on) with
  the same schedule; 4 is the card's recommendation, 8 more conservative [pack].
- `encode.caption`: a JSON caption used instead of the prompt (the take keeps the prompt); set it rather than
  putting JSON in the prompt when the user wrote words; Enhance should be bypassed with it [pack].
- `model.variant`: `dev` (bf16 files; int8 is made at load) [pack].
- `model.precision`: `int8` (default, about 17 GB a run) | `bf16` (about 26 GB, same composition) [pack].
- `seed.seed`: -1 random [pack]. A new seed re-runs sample and decode only, unless Enhance is on [pack].
- Quick tiles: elements, variant, No enhance, canvas mode [pack].

## Prompt style

Plain text or JSON [docs]. A prompt that starts with `{` is checked against the caption schema and refused with the
checker's first problem [docs] [pack]. Serialise JSON compact, non-ASCII as is (`separators=(",", ":")`,
`ensure_ascii=False`) [docs].

Text to image, the JSON caption, keys in this order [docs]:

- `high_level_description`: one or two sentences on the whole image. Optional, strongly recommended.
- `style_description` (optional): `aesthetics`, `lighting`, `photo`, `medium`, `color_palette` for a photograph
  (`medium` "photograph"); `aesthetics`, `lighting`, `medium`, `art_style`, `color_palette` otherwise
  ("illustration", "3d_render", "painting", "graphic_design"). Exactly one of `photo` / `art_style`;
  `color_palette` may be left out, else last.
- `compositional_deconstruction` (required): `background` (a string), then `elements` (a list, may be empty).
  An object element: `type` "obj", `bbox`, `desc`, `color_palette`; a text element: `type` "text", `bbox`, `text`
  (the literal words, `\n` for a line break), `desc`, `color_palette`. `bbox` is `[y_min, x_min, y_max, x_max]` in
  0-1000 from the top-left; `bbox` and `color_palette` are optional [docs].
- Colours: uppercase `#RRGGBB`, no shorthand; include the background's colour and both highlight and shadow colours
  for more control [docs].

Edits (with references) describe the edit, not the picture [docs]. Plain: one direct sentence naming the images
("Change the sign text in image 1 to "IDEOGRAM"") [docs] [pack]. JSON: one key `instruction_caption` holding five
keys in this order [docs]:

- `high_level_instruction`: one sentence on how the output relates to the references.
- `content_change_instructions`: one entry per change asked for. Types [sp]: `object_add`, `object_remove`,
  `object_reference:object_modify`, `object_reference:object_move`, the same for `character_` and `text_`, or one of
  `style_reference`, `perspective_shift`, `spot_change`, `background_variation`, `color_palette`, `layout_reference`,
  `background_removal`, `ui_change`, `inpainting`, `upscale`, `resolution_changes`, `aspect_ratio_changes`,
  `general_edits` (when none fits). A `_remove` type only with one reference [sp].
- `content_that_stay_the_same`: everything not asked to change: `object_reference:object_same`,
  `character_reference:character_same`, `text_reference:text_same`, `background_reference`, `layout_reference`,
  `style_reference` [sp].
- `style_change_instructions`: `style_reference`, `style_transfer`, `color_palette`; may be empty. A colour,
  material or light change goes here even for one object (and in the content list too) [sp].
- `style_that_stay_the_same`: `style_reference`, `color_palette`; may be empty [sp].
- Every entry is `{type, desc}`, in that order [docs]. Each desc: a direct instruction naming its image ("the man
  from image 2, wearing a tweed jacket"); concrete colour, material and size for anything added; position in words
  (top-left, center), no boxes; text quoted exactly; both ends of a style change [docs] [sp].

## Speed and memory

All Mac numbers: M5 Pro 64 GB, torch 2.15 MPS, int8, 1024 x 1024, parts loaded in sequence [pack].

- Text to image: about 74 s (encode 6, load + 12 steps 62, decode 6), 5.1 s a step, 17-19 GB [pack].
- Edit, one reference: about 91 s (6.6 s a step); two: about 111 s (8.3 s a step), 17 GB [pack].
- Eight 1 MP references: about 24 s a step, 5 min a run [pack].
- Enhance: 1-4 min more (one token at a time on the Mac) [pack].
- Turbo: 8 steps about 57 s, 4 steps about 40 s a 1 MP run (5.5 s a step with the LoRA) [pack].
- 4K (4096 x 2304) at 4 steps: see GOTCHAS.md; Chunked decode 27 GB, 18 s at that size [pack].
- bf16: about 26 GB a run [pack]. Weights: dev 35 GB on disk, the Magic prompt add-on 2.9 GB [pack].

## Pitfalls

- A palette on an edit does nothing and the field is hidden there [pack].
- A JSON prompt with keys out of order, an unknown key, `photo` and `art_style` together or a lowercase hex is
  refused [docs] [pack].
- The prompt is at most 2048 tokens [docs] [pack].
- A reference side under 256 px is refused [docs] [pack].
- Licence: Ideogram 4.6 Non-Commercial; commercial use only under US$1M revenue, and hosting it for others (an API or
  programmatic access) needs Ideogram's written agreement [pack]. Point the user to the licence; do not judge it.

## Recipes

The exact values are the recipes sent with this guide (model.yaml `recipes`); set each param with change.

- `standard`: 1024 x 1024, text to image.
- `edit`: references first; the output is image 1's size, snapback on.
- `restyle`: an edit that changes the whole picture: snapback off.
- Not settings: a palette (text to image) is `encode.palette`; a two-reference edit names image 1 and image 2.

## Sources

- Makers (read 2026-12-11, commit 8d4685de):
  https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md,
  https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/inference.md,
  https://github.com/ideogram-oss/ideogram4.6/blob/main/src/ideogram4/magic_prompt_system_prompts/image_to_image_v1.txt,
  https://github.com/ideogram-oss/ideogram4.6/blob/main/src/ideogram4/magic_prompt_system_prompts/text_to_image_v1.txt.
- Model card: https://huggingface.co/ideogram-ai/Ideogram-4.6-dev.
- Pack: runner_service/packs/ideogram/model.yaml, torch.py, GOTCHAS.md, workflows/ideogram-4-6.json,
  licences/ideogram-4-6-non-commercial.md; docs/plan/77-ideogram-pack.md (measured runs);
  runner_service/tests/test_ideogram_golden.py.
