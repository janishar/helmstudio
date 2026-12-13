# AssistantDrawer

The Assistant drawer (assistant/assistant.tsx, `ast drw`): a 340px panel on the right, its header, what it sees, the thread and the composer. On a phone it is a bottom sheet (`ast sheet`).

- Box: fixed 14px from the top, right and bottom, 340px, 16px padding, 34 / 14 corners, `s1` with a top sheen and a deep left shadow; parts 10px apart. Full screen (`full`) starts at 104px from the left and centres a 720px column. Full screen adds a size toggle (`ib`) before its Minimize-2 button, its icon and name what a click does: A↓ "Compact" while Relaxed, A↑ "Relaxed" while Compact. Relaxed, the default in full screen, makes the column's text and controls 1.2× (`full relaxed`, CSS zoom; the header stays). Remembered in the browser; the drawer is always Compact (owner, 2026-11-30). Its buttons carry the drawer's bevel (light top, dark bottom, small drop) except `x` and `un`.
- Header `dh`: the Assistant mark (26px, 9px corners, the green gradient `#d8f58c` → `#3c9a2e`, white glyph), then 32px icon buttons `ib` (10px corners, `s3`, `t2`; open is `s5` with `t1`): Memory, Chats, Hub, Full screen, Minimize, and the 28px Close `x`. A Working or Waiting chip takes the title's place.
- `where`: "Sees" and pills (`s3`, `t1b`, 11px). `rem`: one 11px line, amber `#f2c14e` for a remote model, `t2` with `local`.
- Thread `thr`: a column 10px apart that fades in over its top 40px and sticks to the end. Its words `msg`: `s2`, 18 / 6 corners, 13/19, up to 94% wide. Yours `msg me`: right, `s4`, 18 18 6 18. A steer waits dimmed (`steer`). A notice `msg note`: amber text and 1px ring. Working `msg think`: `mono` 12px `t2` with a spinning `a2` loader.
- Order in a reply (owner, 2026-11-28: "why the action comes before the steps"): the steps it took (lines, folded older ones) first, then its answer text, then the choice cards.
- Live steps (alpha.6, owner 2026-11-28: "yes show each step in the panel"): while a turn works, each tool call shows its line as it starts, a spinning `run` loader and a short present label ("Making the board…"), and the line turns into its done tick ("Reading the board", or the tool's own words such as "Made board Fox"). `Thinking… N s` starts again at each new line and hides under a running one.
- Repeated steps (owner, 2026-12-08: "chat ui issue"): the same done read right after itself is one line with `×N` ("Reading the board ×2"); a step with Undo, a check or takes keeps its own line. The Using skill line (`sku`, a2 16% tint, book icon inline, one 30 px row) leads the steps; never the skeleton class `skl`.
- Stop its runs too (alpha.6, owner 2026-11-27: "yes build it"): after Stop, when the Assistant's runs on the screen still go (a Magic board's runs by Assistant), a `msg think` row says "Its N runs are still going." with chips "Stop its runs too" and "Leave them"; a new message takes it away.
- Pick-one cards `opts` (alpha.6): while a card after them waits on its Apply / Yes they are disabled (hint "Answer the card first", keys 1–4 off), since a pick sends a message and a message cancels the card; the Assistant also sends no options in a step that asks on a card.
- What it did `al`: a list on `s1`, 12px corners, 28px rows in `t1b`; icons `ok` `a1`, `run` `a2` (spins), `bad` `#ff8a80`, `wait` amber, `skip` `t2`.
- Composer `cmp`: `s3`, 18 / 8 corners, 8px padding; a borderless 13/19 textarea; the row `cmpb`: Attach (`att`, 30px), Auto (`aut`, a 26px pill on `s4`; on is a 22% `a1` tint with a 1px `a1` ring), the model chip (`aut mdl`: the Auto pill's look, weight 500, the model name only, up to 14ch then an ellipsis; open is `s5` with `t1`; a button with aria-expanded; not on a phone; owner 2026-12-01) whose click opens its card `tip mdl-tip` above the composer: four rows, Model, Thinking (the level, or off), Context (`157k / 200k`: the chat's last prompt over the model's window, a 96 × 3px bar under it, `a1` on `s3`) and Cache (`Cache 30d`: the model's 30-day hit %, from the admin cache; else `Cache`: the last call's; – when unknown) (`t2` labels, `mono` `t1` values), Esc or a click outside closes it, a hint line with `kbd` keys (`mono` 10px on `s4`), Stop (`no`) while it works, and Send `snd` (34px, 12 12 12 5 corners, `a2` with `on2`, 0.55 when disabled).
- The phone sheet: from 25% of the height to the bottom, 28px top corners, a 40×5 grab bar in `ln`, every tap target 44px.

The amber, coral and green values are literals in the code, not tokens. The consumer provides the chat entries, the screen's name and the handlers; Enter sends, Shift+Enter breaks the line.
- Check line (built, alpha.9 row 14, plan 46 phase 3; board docs/mock/AssistantControl.dc.html): a row of `al` after
  a change, `chk`, 44px, 9px corners: a check in `ok` and "**Checked** · what it compared" on a 9% `a1` tint; `chk
  dif` a triangle in amber, "**Doesn't match** · what differs" on an 11% amber tint and the frame it looked at (`fr`,
  a 56 × 32 button, 6px corners, a 12% white ring; a tap opens it full screen); `chk nc` an eye-off in `t2`, "Not
  checked by eye · why" in `t2`, no tint. The frame shows only on Doesn't match (owner, 2026-11-29). A press line
  names the menu item in its words ("Shot 2 › Fit › Fill"); a read-more line has a book in `t2`, "Read more ·
  <part>".

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignAssistantGlobal G1–G3, G7, G8, G10 and RedesignCreate S4–S6: Full screen / Float / Minimize; docked header "Sees: Create"; "Best next"; chats list with search and menu; Memory tabs with counts and inline edit (Memory itself lives in Settings › You); the model card is info only with "Change in Settings" (open point 9 (a)).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- **Header**: Assistant, Chats, Memory, ⋯ (Settings for an admin, Full screen ⇧⌘J, Relaxed in full screen, Float or Dock, Minimize; a right-click on the header the same), Close. One quiet line under it: the screen it sees and "this machine".
- **Footer**: the model chip names the model ("Claude Sonnet 4.6 ▾"); its card shows name, id, Thinking, Context, Cache, right-click Change in Settings, Copy model id. Auto's tip two short lines. The box reads "Ask · @ for takes" ("Steer…" while it works); no ⌘J hint.
- **Setup and off** (G2): an admin not set up sees three asks, where it runs (Claude, DeepSeek, Local), Set up and "Later: ⌘J"; Off with Turn on, or "Ask your admin"; Not set up "Ask your admin".
- **Thread** (G3–G5): a take in an answer has Open, Details › (What went in) and Use in › on the shared menu, Show in Gallery (`/gallery?take=<id>`); an answer's Copy on hover, Undo what it did last in red; Retry greyed "Runs going" while its runs go; Not checked; an option's Best. Steer and stop: Next step, "2 runs going", Stop runs, Leave.
- **Chats** (G7): Chats and New chat on the head, Search, rows with title and when (14:02, Mon, 21 Nov), the open one ticked, Older ›, No chats; Rename (title 1–120) and Delete chat… (Can't be undone · Cancel · Delete).
- **Memory** (G8): kinds as `.seg` tabs with counts (Chats reads Summaries); shimmer while reading; "Memory didn't load" with Retry; Nothing yet; edit in place with Cancel and Save; Only you and Clear all in the foot (Goes Likes, projects, summaries · Stays Chats · Can't be undone).
- **@ picker** (G10): No match; keys ↑↓ ↵.
- Errors: a provider's in one line ("deepseek busy") with Retry and Details on their own row; "Broken answer"; limits as the NoticeBar.

### Floating height, 2026-12-08

- Height drags at the floating drawer's bottom edge (`.ast-rz`), at least 320px, kept in this browser (owner: "make assistant resizable height"; alpha.12 row 24).
- Float / Dock: the Magic player has the same pair, Float on the docked player, Dock on the floating one (PictureInPicture2), remembered in this browser; it floats while the side panel stays open (owner: "give floating screen option even the menu is not closed"; alpha.12 row 27).
- Memory tabs: flat (no bevel inside `.ast`), centred, 6px above the rows (owner: "better margin"; alpha.12 row 32).

### Attach any file, 2026-12-08 (alpha.12 row 4; board Assistant 12g; API 1.146)

- The paperclip is "Attach a file" (paste and drop the same): images and audio (wav, mp3, m4a) upload as takes, at most 8; text files (txt, md, csv, json, srt, fountain, any `text/*`) and PDFs are read in the browser and go as text (a scan as pictures, below), at most 4 and 60k characters in all. Video from alpha.13 row 3 (below).
- Chips `att-chip` in a wrapping row (`att-row` in your message, 4px apart): an image its 36 × 24 picture; audio `i.ico` "♪" and its length ("rain-loop · 0:12"); a file `i.ico` a page icon (lucide FileText 13px) and its size ("script.fountain · 12 KB", a PDF "brief.pdf · 3 pages"). `i.ico`: `s5`, `t1b`, centred. In the box each has × "Remove <name>".
- A file the message can't take: the chip `att-chip bad` (1px `bad` ring) and one `att-err` line under the chips (11/15, `bad`, `role="alert"`): "Files over 60k characters" (the file that passes the cap and those after it). Send waits until it is removed.
- Refused on attach (the drawer's error line): "Attach images, audio, video, text or PDF", "At most 4 files", "At most 8 images, audio and video" (video from alpha.13 row 3).
- "This model can't see images" shows only for an attached image.

### Attach a video, 2026-12-08 (alpha.13 row 3; board Assistant 12h; API 1.152)

- mp4, mov or webm (paperclip, paste, drop), up to 10 min and 2 GB; counts with images and audio (at most 8). Not an H.264 MP4: converted in the browser first.
- Chip: the poster as the 36 × 24 picture (`i.pic.vid`, cover) with a 9px white "▶" centred (text-shadow), then name and length ("street.mp4 · 0:24"); the same in your message.
- While busy the chip says its step: "clip.mov · Optimising 40%", "· Uploading 48%"; × stops the conversion or the upload.
- Can't convert: the drawer's error line "Can't convert this video here. Use MP4 (H.264)."; no chip.

### Attach a PDF, 2026-12-09 (alpha.13 row 53; board Assistant 12i)

- The file chip (page icon). Long: cut at a page, "script.pdf · 40 of 120 pages". Scanned (no text): its first 4 pages upload as pictures, "· uploading…" until they have, then "scan.pdf · 4 of 9 pages"; Send waits.
- Your message: the page pictures as image chips ("scan p1"), then the PDF chip ("scan.pdf · 9 pages").
- Page pictures count with images, audio and video: past 8 the PDF's chip goes `bad` with "At most 8 images, audio and video".
- A blank drawn page is left out. The chip goes `bad`: "Can't read this file" (no page drew), "Can't upload", "Over 100 MB".

### Background runs (plan 80, alpha.16 row 10; board AssistantBackground BG1–BG7; built: `components/assistant/runs.tsx`, CSS `.ast .bgl`, `.rc`, `.rch`, `.bgpop`, `.chip.bgc`)

- Waiting line (`bgl wait`): `s1`, 12 / 5 corners, an `a2` spinner, "Waiting for run · 38% · 0:24", a 26px `ch` chip "Background" (download-arrow icon).
- Background run line (`bgl`): the same box, "Running · 38% · Shot 2" and its time (mono, `t2`), a 3px bar (`s4`, fill `a2`). The composer is free ("Ask · @ for takes").
- Header chip (`st rch`; only with 2 or more): spinner and "2 running"; a click opens its list (`pop`, 240px, `s2`, 1px `s5` ring), one line per run.
- Result card (`rc`): `s1`, 16 / 6 corners, a 72 × 44 thumbnail (7px corners), title 600, "Done · 2:41" `t2`, Open (and Continue, the drawer's `go` at 30px, while the chat is idle and the run not read: Auto off, or it was stopped); a cancelled run reads "Stopped"; failed: a coral "!" tile, "Failed · <reason>" in `bad`, Retry and Open run.
- Closed or minimized: a kit Toast ("Shot 2 done · Open", tone ok; failed: bad) and the pill's `new` dot ("New answer · Shot 2 done").
- The wait's own line, once moved, is hidden ("In the background"); after Stop it reads "Stopped" in `t2`.
