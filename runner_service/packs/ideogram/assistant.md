# Ideogram 4.6: assistant guide

## Card

Ideogram 4.6 (workflow `ideogram-4-6`) makes stills from text and edits or combines up to 8 reference images (any
reference makes the run an edit). Strong at text inside the picture: quote the exact words. 12 fixed steps, no steps,
CFG or negative prompt. Colour palette (up to 16 colours) on text to image only. Edits keep image 1's size and
restore what did not change (snapback; off for restyles). About 1.5 min and 17 GB a 1 MP run on a 64 GB Mac (int8).
Enhance (`enhance.bypass` false, the Magic prompt add-on) rewrites a short idea into the JSON caption on the host: 1-4
min more. Non-commercial licence; commercial use only under US$1M revenue.

## Good at

Tags: [pack] = this pack's files and tests, [docs] = the makers' prompting and inference guides (Sources).

- Text in the picture: write it in quotes, exactly as it should read; the W0 runs spelled "HELMSTUDIO" and changed
  it to "IDEOGRAM" in an edit [pack].
- Edits by position: "put the hat from image 2 on the fox in image 1" [docs] [pack].
- Enhance: Ideogram's own magic prompt (a LoRA on the text encoder, run locally) turns a short idea into the JSON
  caption, and on an auto canvas without references picks the aspect; with references it writes the edit's instruction
  caption from them [pack] [docs].
- Colour palettes: `encode.palette` steers the main colours of a text-to-image run [docs] [pack].
- Sizes 256 to 8192 per side on a 16 px grid, at most 4096 × 4096 pixels and 6:1 [docs].

## Weak at, or not known

- A palette does nothing on an edit (the W0 test): it is hidden with references [pack].
- More references are slow: about 1.5 min with one, 5 min with eight at 1 MP each [pack].
- No transparency (references lose alpha), no LoRAs, no looks tiles, no Ask workflow [pack].

## Prompts

- Plain sentences work; a JSON caption works better [docs]. A prompt that starts with `{` is checked against the
  caption schema and refused with the checker's first problem [pack].
- Text to image JSON: `high_level_description`, then `style_description` (`aesthetics`, `lighting`, `photo` or
  `art_style`, `medium`, `color_palette`, in that order), then `compositional_deconstruction` (`background`,
  `elements`) [docs].
- Edit JSON: one key, `instruction_caption`, with `high_level_instruction`, `content_change_instructions`,
  `content_that_stay_the_same`, `style_change_instructions`, `style_that_stay_the_same`; each entry `{type, desc}`,
  the desc naming the image it comes from [docs].
- Colours are uppercase `#RRGGBB` [docs].

## Recipes

- `standard`: 1024 × 1024, text to image.
- `edit`: references first; the output is image 1's size, snapback on.
- `restyle`: an edit that changes the whole picture: snapback off.

## Sources

- https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/prompting.md
- https://github.com/ideogram-oss/ideogram4.6/blob/main/docs/inference.md
