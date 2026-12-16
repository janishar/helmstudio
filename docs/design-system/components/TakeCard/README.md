# TakeCard

A take in the Gallery grid (gallery.tsx `TakeCard`): its picture, its short name and place · time (plan 49, docs/mock/Gallery2.dc.html frame 1). Cards fill an auto grid of `size-card-min` columns, `space-rail` apart.

Built:
- The card is a button with `shadow-bevel`, `radius-field`, `space-card` between parts; disabled at 0.5 opacity.
- Picture: 16:10, `radius-field`, on `s1`, cover-fit. Image: its thumbnail. Video: its poster with a length badge (`hs-len`: play mark + mono 10px on 90% `s2`, top left). Audio: the `wave` tile with its length. Other kinds: a dashed `dash` box with a file icon and the kind.
- Selected (`aria-pressed`): a 2px `a1` outline inside the picture. Starred: a 14px `a1` star top right. While selecting, a ticked `a1` disc top left.
- Name: `take-title`, one line: the short name (`shortName`: the title up to its first `(` `:` `,`, at most 6 words; a joined title, `Board · Block`, its first 30 characters and `…`, the name a Timeline refusal says); the whole title is the card's tooltip. Sub-line: `mono-sub` in `t2`, place · time (`placeLine`: the place's title, `Take.place` from API 1.126, else what made it; `14:02` today, `Mon` this week, `3 Nov` this year, else with the year). Both sit 8px in from the card's sides, with 8px under the sub-line, so the text never touches the bevel (owner, 2026-11-27: "the card text is merging with the left-right borders").

Audio looks (CreateMusicSound frame 7, picked 2026-11-27; built in alpha.6):
- Music: an album cover. The gradient comes from the prompt's mood; a vinyl disc peeks from the right; the title in `wordmark` white top left; a Music badge (`kind-music`) and the length bottom left.
- Sound and voice: one glowing orb on `s1` with a soft halo in the kind's colour: sky `kind-sound` with the audio-lines glyph, amber `kind-voice` with the mic glyph; a badge top right and the length centred under it in `t1b`. Colour and badge tell them apart.
- Hover on an audio card shows a round play mark (`t1` disc, `g` glyph, `shadow-play`).

The consumer provides the take (kind, title, thumbnail, length, starred), `on`, `selecting` and the sub-line. Pictures here are neutral stand-ins; the cover gradient is the board's example.

Plan 49 (built, alpha.9 row 48 phase 1):
- Marks are icons, not text: Upscaled (the Upscale glyph), Edited (pencil, a plugin tool's take), Revoiced (the Revoice glyph), each an `rvtag` pill bottom left of the picture with its name as the tooltip and label.
- Voice and sound in a mixed grid: the face is the take's words (`wordsOf`: the prompt's first line, else the title), 13px 600 in `t1`, two lines, on `s1`, with the mic (voice) or audio-lines (sound) glyph bottom left and the length bottom right in mono 10px. Music keeps its album cover.

Stacks (built, alpha.9 row 48 phase 2, API 1.126; Gallery2 frames 1 and 2):
- A stack's tile is its cover (the member made cover last, else the starred newest, else the newest) with `×N` (mono 11px 600, the lucide `Layers` at 11px before it, `on1` on `a1`, `radius` 6px) bottom right of the picture, and two cards behind it that read as a pile (owner, 2026-11-30: "stack is not visibly differentiable"): `s5` with a `t2` 40% ring 10px in and 5px up, then `s4` with an `s5` ring 20px in and 9px up; 10px of room over the card, kept by every tile of a grid that shows stacks (one row height: the edges stay in their own tile, the grid's window keeps its row stride). A lone take has no edges.
- Enter, a double-click or `×N` opens the stack: its members fill the grid, each sub-line its mark · time (Up, Edit, Voice), else place · time. A single take's double-click still opens the full preview.
- The inspector's Versions strip is the take's stack, oldest first (`GET /takes?stack_id=`); hidden for a lone take.

Name stacks (built, alpha.11 row 4; docs/mock/GalleryNameStacks.dc.html; owner: "gallery stack by file name if similarity is very much in name"):
- Takes of one kind stack when their titles match once a known image, video or audio extension (`.png`, `.jpg`, `.mp4`, `.wav` …) and then the trailing markers are removed, ignoring spaces and case. Markers: `_v2` / ` v3`; `final` and `copy` only after `_` or `-` (`_final`, `-final`, ` - final`, `_copy`, ` - copy`), so "Grand final" and "Photo copy" stay whole; `copy 2`; `(1)`, `(copy)`, ` - Copy (2)`; `take 2`. A bare digit run is not a marker: `IMG_0001` / `IMG_0002`, `shot_010` / `shot_020`, `shot_01` / `shot_10` never stack; `shot_01 copy 2` and `shot_01 - Copy (2)` stack with `shot_01`. Different kinds never stack. A lone take (count 1) shows its own short title, not the stack name.
- The tile is the stack tile above (newest take's picture, `×N`, two offset edges), its name line is the shared name (`shot_01`), not the cover's title; the sub-line stays place · time.
- Enter, a double-click or `×N` opens it: members fill the grid, each with its own name, and a "Stack · shot_01" chip (`aria-label` "Close stack") sits in the filter row; × or Esc goes back.
- Right-click: Open stack, Names off, then the take's rows (ContextMenu, Name stacks; ContextMenus frame 28). The Stack names switch in FilterChips turns it off too.

Places (built, alpha.9 row 48 phase 3, API 1.126; Gallery2 frames 1, 3 and 4):
- The sub-line's place is the project, board or batch title. Magic takes are named when made ("Toy shop · Shot 3", "Toy repair shop · Front"); an opened stack's member and a Versions thumb show the name's last part (Front, Side) when it has no mark.
- The inspector's Place row (after the prompt): "Place", then the title as a mono 12px `t2` link to the board, project or batch; right-click: the place menu.
- A voice or sound word face carries the app's own orb (`SoundOrb`, 24px: the glowing voice mic or sound wave, as a sound tile's centre), not a plain glyph (owner, 2026-11-30: "use current icon").

What went in (alpha.10, plan 54; Gallery2 frame 8; classes `mw-h`, `mw-in`, `mw-p` in bundle.css):
- The inspector's Made with gets an **Inputs** row under the prompt: the label "Inputs" (`mw-h`), then one thumb per input in the order sent (`mw-in` > button > `mw-p`, 84 × 52, three a row, `radius` 9 / 4 tail, cover-fit on `s3`).
- Each thumb carries its tag bottom left (`mw-p i`, mono 9px 600 white on 70% black): the pack's own mention (`<Picture 1>`, `<image3>`). First and last frame inputs are tagged `First` / `Last`.
- A cut sheet cell shows only that cell (`mw-p cut`, background size and position from the row's crop) and is named under the thumb (`small`, 10px `t2`, two lines at most): "Mara · back view".
- Video: its poster with the length top right (`mw-p em`). Audio: the sky wave tile (`mw-p au`) with its length.
- Hover rings the thumb in `a1`; a click opens the input full screen (MediaViewer, a cut one with its cell boxed).
- No inputs: no Inputs row. The prompt stays three lines until clicked. The same row sits in a Magic block dialog's Model reads for a block with no take (StoryboardPanels frame 7).
- Right-click on a take: What went in (ContextMenu) scrolls the panel to Made with.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- **One media look** (RedesignCards 2.1): title `text-ui` 600, sub-line `text-meta` "place · time" with short times ("Board 1 · 2h"); the kind as an 8px dot (`kdot k-*`).
- **Corners** (2.3): top-left select tick, then star; top-right a mark ("Up", "Edit"); bottom-right one badge with length and stack count ("8.0 s · ×3"). Stack edges stay.
- **States** (2.2): hover lifts 1px with `shadow-pop`; focus the 2px `a1` ring outside; selected an `a1` ring; off 45%; loading the shimmer; failed a `bad` ring and the word "Failed".
- **⋯ on hover** (2.4): a 28px round ⋯ top-right opens the take menu. The card is a `<button>`, so the card and the ⋯ sit side by side in a wrapping div.
- **Select mode** (Create S8): unpicked cards dim 15% only while selecting; a floating bar with the count; Delete leaves "Deleted 3 · Undo".

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Gallery card: kind dot before the title; hover lifts 1px with `shadow-pop`; focus `a1` ring 3px out; corners as Cards 2.3 (select circle, star, marks, "8.0 s · ×3"); the ⋯ (`card-more`, "More for <name>") on hover.
- Select mode: unpicked cards dim; a floating bar with the count. Keys S (star), ⌫, ⌘A, arrows, Space on an image.
- **Delete with Undo** (`useUndoDelete`): hidden at once, a 10s Undo Toast, the DELETE when it ends, on another delete, on close or when the page is left; the Assistant's delete returns the Undo too. No confirm.
- Audio shows as rows with their class tag; uploads as upload cards; empty "Nothing yet · Create · Upload".
- **TakePanel** (S9, exported): title and line, Use in › (that submenu alone), Reuse settings, Add to timeline, Star · Rename · Download · ⋯ (the rest of the take's menu), then folds Made with, Lyrics with Copy, Lineage, Versions. The same panel is Create's Inspector Take tab.

### As built (plan 63)

- RedesignCards' "↔" mark is dropped as built: the Edited mark already says a take was changed.

### Image → SVG (alpha.13 row 2, plan 65; ImageToSvgBoard SV4)

- An SVG take's card: the **SVG badge** (`svg-badge`: `s3` pill, 10px bold, 0.06em tracking, `t1`) at the
  picture's top left, 8px in (hidden while selecting: the tick sits there); the take panel's picture shows it too.

Session sections (built, alpha.18 row 1, API 1.172; docs/mock/GallerySessions.dc.html): with View ▾ › Group: Session the
grid becomes a section per session, its SessionHeading (design system README, Gallery sessions) then its cards in the
same auto grid; a card there shows its time only under its name (the heading names the place).
