# helm mcp: helmstudio in Claude Code and Claude Desktop

[← Docs index](../README.md) · design: [plan 16](../plan/16-mcp.md)

`helm mcp` is an MCP server over stdio. An agent uses it to do what you do in the studio: find a workflow, run it,
wait, look at the takes, batch, pick, put takes on a Timeline and export, and build Magic boards. It calls the API as you, with your
`helm login`, so it sees only your things.

## Set up

1. Build the CLI and sign in once, with the key file so no env var is needed:

   ```sh
   make -C cli build                      # cli/bin/helm
   cli/bin/helm login --url http://127.0.0.1:8300 --email <your ADMIN_EMAIL> --api-key-file deploy/secrets/helm_api_key
   ```

2. **Claude Code** (for every project: `-s user`):

   ```sh
   claude mcp add -s user helmstudio -- /absolute/path/to/cli/bin/helm mcp
   ```

3. **Claude Desktop**: add it to `~/Library/Application Support/Claude/claude_desktop_config.json` and restart the
   app. Use the absolute path: Desktop does not read your shell's PATH.

   ```json
   { "mcpServers": { "helmstudio": { "command": "/absolute/path/to/cli/bin/helm", "args": ["mcp"] } } }
   ```

**With the Mac app** ([guide](mac-app.md)), `helm` is inside the app and the studio is on port 8310:

```sh
/Applications/helmstudio.app/Contents/Resources/bin/helm login --url http://127.0.0.1:8310 --email <admin email> \
  --api-key-file ~/Library/Application\ Support/helmstudio/stack/deploy/secrets/helm_api_key
claude mcp add -s user helmstudio -- /Applications/helmstudio.app/Contents/Resources/bin/helm mcp
```

`helm` keeps one address, so it points at one stack at a time.

If the session expires, run `helm login` again; the server picks up the new tokens on its next start.

## Check it works

1. `cli/bin/helm whoami` prints your account (on the dev stack the admin is `ADMIN_EMAIL` from `auth_service/.env`).
   `helm login` asks for the password, so run it in a real terminal, not through a chat's `!` command.
2. `claude mcp list` shows `helmstudio: … ✔ Connected`. If not, run `helm mcp` by hand: an error on start is the
   reason (most often an expired login).
3. Open a **new** Claude Code session (one already open does not see a server added later), type `/mcp`:
   helmstudio is listed with its tools. Ask "using helmstudio, list my workflows".
4. Claude Desktop: after the restart, Settings › Developer shows helmstudio as running.

## Tools

Reads (never ask):

| Tool | Does |
|---|---|
| `list_workflows`, `get_workflow` | Workflows and their params (types, ranges, defaults) |
| `plan_run` | Where a run would go and what it would load, before it starts |
| `search_takes`, `get_take` | The gallery (newest, oldest, starred, name or longest first); one take with a small thumbnail the agent can see |
| `list_library` | Elements, looks, voices and LoRAs |
| `batch_status`, `review_batch` | A batch's rows, steps, decisions and chat; the rows waiting at a gate |
| `list_timelines`, `show_timeline` | Sequences; one for an agent (every clip flat: ids, times in seconds and frames, its revision) with its exports |
| `try_timeline_edit` | Tries edit ops on a sequence without saving: the diff it would make, or the op that fails and why |
| `timeline_revisions` | A sequence's history (the last 100: who, via what, which ops), or one revision's document |
| `timeline_frame` | The picture at a time as an image (an image take, or a video's nearest stored frame: first or last) |
| `wait_run` | Waits for a run (up to 10 min, with progress) and returns its take ids; `out_dir` saves the files |

Writes (your client may ask, depending on its settings):

| Tool | Does |
|---|---|
| `run_workflow` | Starts a run and returns at once; at most 4 of this server's runs wait at a time |
| `cancel_run` | Stops a run |
| `upload` | A local png, jpeg or webp image, or a wav, mp3 or m4a sound (its length from the WAV header or ffprobe, else `duration_s`; `sound`: music, sound or voice), becomes a take |
| `start_batch`, `pick`, `batch_chat` | Start a batch; answer a gate or judge; talk to the director |
| `batch_control` | Pause, resume or run again a batch; retry a row (from a step) |
| `manage_timeline` | Rename or duplicate a sequence |
| `add_to_timeline`, `export_timeline` | Append takes (a new sequence without an id); export it (`out` waits and saves it; a path without an extension gets the file's, `.mp4` or `.mov`). `settings` (below) |

Marked `destructiveHint` (the client asks before each one). The deletes cannot be undone; a sequence edit can
(Undo in the app, or `restore_timeline`):

| Tool | Does |
|---|---|
| `edit_timeline` | Applies edit ops (split, trim, move, remove, lift, replace, set, add, insert, …) in order, all or nothing, on the `base_revision` it was planned on; one Undo step |
| `restore_timeline` | Brings back a kept revision as a new one |
| `delete_take` | A take leaves the gallery |
| `delete_run` | A finished run (its takes stay) |
| `delete_session` | A session with nothing running (its takes stay) |
| `delete_timeline` | A sequence (its takes stay) |
| `stop_batch` | Cancels what a batch has not finished (finished rows stay) |

### Magic boards

The same board tools the in-app Assistant has. There is no card over MCP: a write does what it says when it is
called, and your client's own ask is the Yes.

Work in a film's pre-production order: the script (a Script lane, always the first, of scene blocks: heading, text and
`refs`), the breakdown (each character, prop and place as an asset; each scene's `refs`), the Look book (the
`look_book` op), each asset's sheet (`make_views` with no views; look at it), then frames with their panels (the
beats: action, line, camera; a filled camera is a cut), the Animatic (the user plays it), then shots made from the
frames. Look at each stage's work before the next: each sheet with `get_take`, the panels with `board_frame`. A block or
scene can have its own Look (`request.look_book` a Look, in place of the board's; a scene's reaches the frames and
shots under it), only for a style change the story asks for. A Code shot is a video block on the Code model
(`request.code.style` one of the code styles): `run_blocks` writes then renders it (with `stills_first` it waits at
its stills for `code_shot_go`); `edit_code_shot` with `board_id` and `block` changes or re-renders it (0 tokens).

| Tool | Does | Kind |
|---|---|---|
| `list_boards`, `show_board` | Your boards; one for an agent (block ids, revision, lanes, every block with its request and status, a frame's panels with their times, takes and status, a shot made from a frame's `reads` (what its model reads), assets and their sheets, the Look, scenes with their heading, text and refs, the estimate for what is not done) | read |
| `try_board_edit` | Tries edit ops without saving: the diff and warnings, or the op that fails and why. `look_book {set}` sets the board's Look whole (style words, up to 5 colours, up to 6 mood pictures and the key; null clears it): studio adds it to every picture and shot run. A frame's `request.panels` [{id, length, action, line, camera}] are its beats (studio fills lengths and ids; send ids back to keep takes), `request.look` film or sketch; a shot's `panels_look`. A scene (`kind: scene`, only on the `script` lane, the first) holds `request.heading`, `text` and `refs` (`[{asset}]`, its breakdown); a frame added under a scene starts with its refs | read |
| `plan_board` | What running blocks would cost: GPU seconds per block, lane and in all, the machine, the run order | read |
| `board_frame` | What each visible lane shows at a time (the block, its take and the second into it; on a frame, the panel there); `get_take` shows the picture | read |
| `create_board` | A new empty board (name, size and rates) | write |
| `run_blocks` | Runs named blocks, a lane's, every block not done, or frames' `panels` (`[{block, panel?}]`: a frame's panels with no take in the look, or one panel; `look` film or sketch); scenes never run; plans first and answers the plan and its GPU `seconds` with the runs | write |
| `cancel_runs` | Stops a board's runs still going: of named blocks, a lane, the runs named (`run_blocks`' started) or `all`; a queued run drops at once, a running one at its next safe point | write |
| `make_views` | With no `views`: the asset's sheet, one 2K picture of every angle (a character Turnaround, a prop sheet, a place sheet; `detail` names a prop's detail or a place's area), first on its sheet (`first: false` appends it), a reference only, never a first or last frame. Named views ("Front", "smiling") make single views. No estimate over MCP (`seconds` is null); `reference: false` skips the sheet picture as the reference | write |
| `design_voice` | Designs a character's voice from words (a designed voice named after the asset) and starts one run saying a line; `wait_run`, then `get_take` plays it | write |
| `save_voice` | Keeps the take you picked as that voice's clip and sets the voice on the asset; needs `consent: true` (you have the right to use this voice) | write |
| `send_to_timeline` | The board as a new sequence; the answer has the plan (what went, the bakes) | write |
| `edit_board` | Applies the ops in order, all or nothing, on the `base_revision` (one Undo step, `via mcp` in History) | destructiveHint |
| `restore_board` | Brings back a kept revision as a new one | destructiveHint |

**Cost.** In the app the Assistant asks on a card before a run above your limit (Settings, ask above N GPU minutes).
Over MCP there is no card, so it works like `run_workflow` and `plan_run`: call `plan_board` first and read the
estimate (or `show_board`'s plan), then `run_blocks`. `run_blocks` plans again and puts that plan in its answer next to
the runs it started. `make_views` and `send_to_timeline` say what they started in their answer. Your MCP client
decides whether to ask you before each write; if it runs tools without asking, plan first yourself.

Editing a board: `show_board`, `try_board_edit`, then `edit_board` with the same ops and revision. A stale revision is
refused (`409 board changed since you opened it (now revision <n>)`): read again and plan again. Runs add their takes
as studio revisions, so read the board again before the next edit or send.

Editing a sequence: `show_timeline` (the clip ids and the revision), `try_timeline_edit`, then `edit_timeline` with
the same ops and revision. A stale revision is refused (`409 … now revision <n>`): read again and plan again. Clips
an op makes get ids from the server when the op leaves them out (in the answer's `diff.added`). Batch ops into one
call: 100 revisions are kept. The history shows these edits as `via mcp`.

Local paths (`upload`'s `path`, `out_dir`, `out`) must be absolute or start with `~/`: the server runs in the
client's folder (Claude Desktop starts it in `/`), not yours.

`export_timeline` takes the Export dialog's `settings`: a `preset` (`match`, `youtube_1080p`, `youtube_4k`, `reel` on a
9:16 sequence only, `prores_master`), then any field to change: `video` (`h264`, `hevc`, `prores`), `container` (`mp4`, `mov`; ProRes is `mov`), `size` (`sequence`,
`720p`, `1080p`, `4k`), `fps` (24, 25, 30, 60), `quality` (`small`, `auto`, `high`, `max`; none for ProRes), `audio` {`sample_rate`,
`kbps`}, `range` {`in`, `out`} in seconds, `name`. No `settings` exports as before. `plan_only` shows the plan first:
re-encode or stream copy, the size estimate, the reasons and the hosts that can encode it. Example: "export it as
YouTube 4K to ~/Desktop/cut".

Resources: `helm://take/{id}` (metadata and thumbnail) and `helm://workflow/{id}`. No prompts. Admin tools are not
offered. Errors come back as the API's own text (for example `404: take not found`).

An API call that gets no answer fails after 2 minutes; file saves and `wait_run`'s wait run longer. Cancelling a
tool call in the client stops its requests.

## Try it

Ask: "make a Qwen still of a lighthouse at dusk, then a short LTX clip from it, and put both on a new Timeline and
export it to ~/Desktop/lighthouse.mp4". Then: "cut the clip at 1 s, drop the second half and show me the frame at
0.5 s".

Magic: "make a Magic board with two shots of a fox in the rain, show me what running them costs, run them, then send
the board to the Timeline".
