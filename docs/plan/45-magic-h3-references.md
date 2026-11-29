# 45 · MiniMax H3 references in Magic

alpha.9 row 11 (owner, 2026-11-29: "Yes, add it": MiniMax H3's reference-to-video, Ref2VA, in Magic). Board:
docs/mock/MagicReferences.dc.html; contract 1.116 (contracts/README.md, Magic: references on video). Building waits for
the owner's OK on the board.

## What is there today (checked, 2026-11-29)

- Magic's video kind fills prompt, first, last, length, size, seed (studio `api/studio/magic_runs.go`
  `magicKindFields`); image and frame already fill `refs`.
- Only `2-minimax-h3-image-to-video.json` has a `standard` block; `3-minimax-h3-references.json` has none, so Magic
  never offers it. Its `generate` node already runs `lora: turbo`, and the pack's `addons_with` switches the add-on to
  Turbo Ref LoRA whenever refs, videos or audios are wired (model.yaml). Turbo Ref is `variants: [base]` (alpha.9 row 2).
- The pack's rules: at most 9 pictures (`refs`), 3 videos and 3 sounds (2-15 s each, 15 s in all per kind), 12 in
  all, a sound needs a picture or a video, and none of them with a first or last frame (`not_with`). Mentions: `<Picture
  {n}>`, `<Video {n}>`, `<Audio {n}>`.
- `magicPrompt` already turns an @asset among the refs into "Name <tag>" with the refs param's `mention`.
- `MagicRequest.refs` and `MagicRef` (asset, a block's first / last frame or take) exist and the Assistant's
  try/edit_board already take them.

## The feature

A video block on **MiniMax H3 References** takes references: pictures (assets, frames, stills, a block's first or last
frame), other shots' video takes and voice, music or sound takes. @handles in the prompt name the assets' pictures; the
run picks Turbo Ref LoRA by itself.

## Calls made for the owner (2026-11-29, review on the board)

1. **Two models in the picker, one family**: "MiniMax H3" (first and last frame) and "MiniMax H3 References". Each greys
   what it can't fill with the reason, the existing greyed-field rule: References greys First and Last frame ("Not with
   references: MiniMax H3 References makes the shot from them"); the plain model greys References and keeps them, with
   a "Use References" chip. No automatic model switching.
2. **Videos and sounds too**: one `refs` list, sent by each take's kind (a picture, a video, a sound), because the
   pack already takes them and `MagicRef {block, part: take}` already points at them; two new standard fields
   (`ref_videos`, `ref_audios`) map them. A video or sound is read from its first 15 s (no trim UI in Magic; Create keeps
   its trims). A video reference keeps its sound (`sound: keep`).
3. **Tags**: an @asset among the refs reads "Mara <Picture 1>" (as image models today). A block's take is named by the
   tag on its thumbnail ("<Video 1>"), inserted by a click or typed. Reordering or removing renumbers, and the dialog
   rewrites the tags in the prompt.
4. **Adding**: an @asset typed in the prompt adds its picture (the sheet's first view) at once; + opens a picker with
   Assets, Blocks and Gallery; any block with a take and any asset get "Use as reference in ›" in their menu.
5. **The count and the limits** show under the thumbnails ("4 of 12 · 2 pictures (of 9), 1 video, 1 sound · 9.0 s of
   15 s video"); past a limit, Run is greyed with the pack's own words as its reason line. A referenced block with no
   take refuses the run ("Shot 3 has no take to use yet").
6. **Turbo Ref LoRA** is picked by the pack as today (no new field). The run plan names it and its size; missing, the
   plan points to Models. Base only for now, so on a Base fp8 (NVIDIA) host References greys fp8 in Variant with that
   reason, until row 2.
7. **References follow their block's shown take** at run time (a new take there marks this shot out of date, as a first
   frame does today).
8. **Assets still only words on the plain model**: no change for MiniMax H3 (first / last).

## Open questions for the owner

- One "MiniMax H3" entry that switches workflow by what you give it, instead of two entries (call 1)?
- A trim for video and sound references in Magic (call 2), or first 15 s is enough?
- Should Magic make References the default H3 model when a shot's prompt has an @asset?

## Contract (1.116)

- registry.schema.json `standard.fields`: `ref_videos`, `ref_audios`; `refs` on a video workflow.
- openapi: `MagicRequest.refs` description (sent by kind, numbered per kind, not with first / last); `MagicModel.refs`
  (images 9, videos 3, audios 3, total 12, max_s 15, mentions, audio_needs_picture, not_with).
- No new op: the Assistant and helm mcp set `request.refs` through the existing block op.

## How it is built

- **Pack**: `3-minimax-h3-references.json` gets its `standard` block (kind video, model "MiniMax H3 References", fields
  prompt, refs, ref_videos, ref_audios, length, width, height, seed; `seconds` as the image-to-video one).
- **Studio** (`magic_runs.go`): video's kind fields gain `refs`; refs split by take kind into the three rows params;
  `MagicModel.refs` read from the params' schema (max, rules, mention, not_with); first and last not sent with refs;
  the plan and estimate already count add-ons and `len(videos)` (check that the plan names Turbo Ref).
- **Web** (`block-dialog.tsx`, `menus.ts`, `lib/magic-standard.ts`): the References field (thumbnails, tags, count, +
  picker), greyed First / Last with the reason, "Use References", the tag rewrite on reorder, the menus.
- **The Assistant and helm mcp**: show_board's models carry `refs`; the Magic director skill and the H3 model guide
  (`runner_service/packs/minimax_h3/assistant.md`) say when to use References and how tags read.
- **Design system**: the reference thumbnail (`rf`, its tag), the count line, the greyed slot with its reason, the
  new menu rows (MagicBlockDialog, ContextMenu); the artifact republished after the board is OK'd.

## Phases

1. Board and contract (this commit): owner review.
2. Pack standard block and studio (fields, routing, MagicModel.refs, plan); touched tests.
3. Web dialog, menus, tags; Assistant knowledge; design system; the full `make test` once.

## Voices as references (API 1.120, alpha.9 row 23)

Owner, 2026-11-29: "Yes, build it". On The Lost Lamb the Assistant put Tom's and Pip's pictures as references but
described their voices in words, so H3 made up voices. A `MagicRef` could only be an asset's picture or a block's
frame or whole take.

- Two new picks: `{asset, part: voice}` (the asset's voice clip, sent with its in..out) and `{block, part: turn,
  turn: N}` (line N of a dialogue, **0-based** as `MagicBlockRun.turn`). Both go to `ref_audios` in refs' order, as
  sounds (<Audio n>); on a model without sounds they are kept, not sent.
- A voice with no clip is refused with words to act on: "Tom's voice has no clip: pick one of Tom's lines instead,
  or save a take as Tom's voice"; no voice, a missing line or a line with no take likewise. The plan shows it as the
  block's reason.
- Web: the + picker lists "Tom · voice" and each dialogue line ("Good morning · Tom"), a voice-orb thumb with the
  speaker's name, counted as sounds; "Use voice as reference in ›" on an asset with a voice, "Use as reference in ›"
  on a dialogue line (board frame 4).
- The Assistant: the tools catalog names the picks; the MiniMax H3 guide and the Magic director write References in
  MiniMax's six sections and bind each voice (`<Audio 1> is the voice-timbre reference for <Subject 1> (S1).`),
  never a designed voice in words; base modes follow base-en's instruction line and three fields; LTX notes it has
  no voice reference (owner: "adopt the official format for our assistant prompt drafts").
