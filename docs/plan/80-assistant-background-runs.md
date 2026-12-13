# Plan 80 · Assistant: background runs and an instant Stop

[← Plan index](../README.md)

Owner, 2026-12-13: "why assistant take time to stop, i want here the creation should continue but assistant get
available"; then: "can we have this ability to move wait to background and assistant get free, or it run things on
background when asked". alpha.16 row 10. Boards first: this doc, its index row, the release row, the board
[AssistantBackground](../mock/AssistantBackground.dc.html) (BG1-BG7), ContextMenus frame 35 and the design system. No
service code until the owner approves the frames.

**Status:** Board approved (owner, 2026-12-13: "Approve, build"); P1-P5 built on feat/assistant-bg (f35f9f4d), review fixed, design system updated; full `make test` and the real user test on dev left (P6).

**Verdict.** Waiting on a run never holds the Assistant. **Stop** is instant: the wait in flight is dropped, the run
goes on. A wait longer than **20 s** moves to the background by itself; the turn ends with one live line
("Running · 38% · Shot 2") and the composer is free. A message sent while it waits ("let it run", or anything else), or
the line's **Background** chip, moves it at once. When the run ends, panel open or closed, the chat gets a **result
card** (thumbnail, time) and a toast or the pill's dot. In **Auto** the Assistant then goes on with its plan by itself;
otherwise the card has **Continue**. Several at once: a "2 running" chip in the header. Studio keeps the watch (a new
table), so nothing depends on the tab staying open. About **22 h**.

## Corrections from the scout

1. **The Assistant never calls `wait_run`.** `wait_run` is helm mcp only (`contracts/tools/catalog.json`, surfaces
   `["mcp"]`). The Assistant waits with the **`await` screen action** (`contracts/tools/actions.json:183`), run in the
   web tab by `awaitIt` (`web_service/components/assistant/tools.tsx:580`): it polls the run every 2 s, shows
   "Waiting for run · running · 4:32", and after 10 min answers `still_running` ("Say go on when it is done").
2. **Nothing is in flight in pipelines while it waits.** The turn is parked in the `wait` node (`interrupt`,
   `pipelines_service/assistant.py`), resumed only by the tab's `results`. Stop goes web `stopAll`
   (`components/assistant/assistant.tsx:699`) → studio `PostAssistant` kind `stop` (`api/studio/assistant.go:1142`)
   → `cmd.assistant.steer {stop}` → pipelines `steer_in` (:1599), which cancels a model call only. The web's
   `stop.current` is read by `runBatch` **between** actions (:435); the `awaitIt` loop never looks at it, so the
   results post only when the await ends: "Stopping…" for up to 10 min. **The fix is in the web**, not pipelines.
3. **"let it run · Next step" can't be read.** A message while the tab runs actions is a steer (`assistant.go`, entry
   `steer 'waiting'`); pipelines reads steers only at its `steer` boundary, which comes after the results. So the
   Assistant cannot hear "let it run" until the await ends.
4. **`still_running` already exists** as an action result status (`AssistantActionResult.status`, openapi; pipelines
   `give_back` treats it as ran). The background wait reuses it: no new status.
5. **A run's end:** `runEnded` (`api/studio/batch_record.go:16`) is called in the transaction that makes a run
   terminal (it writes `evt.studio.run_finished` for batch runs): the hook for a watch. There is no user-wide event
   stream: only a session's, a batch's and a thread's (`/v1/studio/assistant/threads/{id}/events`).
6. **Auto** (API 1.68) only runs parked actions without their cards (`assistant.py` `auto`); nothing continues a plan
   after a run ends.
7. **The live line is alpha.11 at API 1.167.0**; plan 79 takes 1.168.0, so this plan is **1.169.0** (the next free
   minor when built).

## 1. Behaviour

**Stop (instant).** Stop aborts the `await` in flight in the tab: it answers `still_running` at once (the run is not
touched), the rest of the batch is `did_not_run`, the results post, the turn ends at its next boundary. "Stopping…"
lasts as long as a model call takes to cancel (under a second). The run becomes a background run (BG6): it gets its
result card, but a stopped plan never continues by itself (Continue only). Stop its runs too / Leave stay as today.

**Background waits.** `awaitIt` on a run waits up to **20 s** (open point 1); past that it answers `still_running`
with `{run_id, progress, stage}` and the model is told: "running in the background; its end comes to you; say so in
one line, don't await it again". The turn ends. The thread shows the run's **background line** (BG2): a spinner,
"Running · 38% · Shot 2", a 3px bar, its time; the composer reads "Ask · @ for takes", not "Steer…". A run that ends
in under 20 s stays inline as today. Runs only: job, download, export and media waits keep today's 10 min (open
point 9).

**Background when asked.** Three ways, all instant:
- the **Background** chip on the waiting line (BG1);
- **any message** sent while an await runs moves it to the background first, so the steer is read at once (no word
  matching: "let it run", "in background", or a new ask all free it; open point 7);
- the model passes `await {what: "run", id, background: true}` when the user said so up front ("make it and let it
  run"): it answers `still_running` at once.

**On finish.** Studio sees the run end (`runEnded`), marks the watch, adds a **result card** entry to the chat and
sends it on the thread's events. Done (BG4): the take's thumbnail, its title, "Done · 2:41", Open; failed (BG7): a
coral "! Failed", the reason, Retry. Closed panel: a toast ("Shot 2 done · Open") and the pill's `new` dot; the
toast only when the drawer is closed or minimized. Then:
- **Auto on** and the run started by this chat's plan: studio starts a turn with input `run_done` (the run's status,
  takes, error); the model goes on ("Next step" on the card while it starts). If a turn is running, it waits for that
  turn to end, then starts (open point 3).
- **Auto off**, or the wait was stopped: the card shows **Continue**; a click starts the same `run_done` turn.
- Either way, the next user message carries every finished-but-unread run, so the model always knows.

**Several at once.** The header chip "2 running" (BG3) while this chat has background runs; a click lists them (each
line as BG2, Stop run on its menu). Other chats with runs show a dot in Chats (open point 5).

## 2. Data (studio)

`assistant_runs` (migration, RLS by owner as every assistant table): `thread_id`, `owner_id`, `run_id`, `call_id`,
`turn`, `state` (`running`, `done`, `failed`, `cancelled`), `auto` (bool: Auto was on when it moved), `stopped` (bool),
`entry_id` (the result card), `read` (bool: the model has had it), `created_at`, `ended_at`. Unique
(`thread_id`, `run_id`).

## 3. Contracts (API 1.169.0)

- `contracts/tools/actions.json` `await`: `background` (boolean, run only) in its input; the description says it
  answers `still_running` past 20 s with the run's id and progress.
- openapi: `AssistantEntry` kind `run` with `run` (`AssistantRunCard`: run_id, state, title, progress, stage,
  take_ids, took_s, error, continue: bool); `AssistantThread.running` (int); POST `…/messages` kind `continue`
  gains `run_id` (Continue on a card; the existing tab move keeps no `run_id`). Fixtures.
- `messages/cmd.assistant.turn.schema.json`: input kind `run_done` and `runs` (on `run_done` and `message`):
  `[{run_id, status, take_ids, error}]`. Fixture valid/invalid.
- `contracts/README.md` "Assistant: background runs". `make contracts-check`.

## 4. Pipelines

- `start`: input `run_done` adds a fenced data line per run ("Run <id> ended: done, takes …") instead of user words;
  `message` input `runs` the same, before the user's words.
- The `await` result `still_running` with `background`: the entry tells the model it runs in the background; the
  system prompt rule: never await it again in this turn; one line, then stop or do work that doesn't need it.
- No change to Stop: the instant part is the tab's.

## 5. Studio

- `results`: an `await` (pending action args `what: run`) answered `still_running` inserts the watch (idempotent on
  run_id); `auto` from the thread, `stopped` from `stopped_turn`.
- `runEnded`: a watch row → state, `ended_at`, the result card entry and its thread event, in the same transaction;
  Auto, not stopped, thread idle → `cmd.assistant.turn` input `run_done`; thread working → kept, started when the
  turn ends (where `takeSteers` runs today).
- Continue (`continue` + `run_id`): the same `run_done` turn. A `message` input adds unread finished runs (`runs`).
- `AssistantThread.running` = count of `running` watches. Stop run on the menu is the existing cancel route.

## 6. Web

- `awaitIt`: an `AbortSignal` (Stop and a sent message abort it → `still_running`), the 20 s threshold, `background`
  arg; the Background chip on the running line.
- `stopAll` aborts the await at once.
- The background line: polls each running watch's run every 5 s while the drawer is open (the same probe as
  `awaitIt`; ponytail: a thread-events fan-out if many runs at once get heavy).
- Result card entry, header chip with its list, toast and the pill dot; the menu (§7).

## 7. Right-click menu (ContextMenus frame 35)

A background run line and its result card: running: **Open run** (Create, its session), **Stop run…**, Copy run id;
done: **Open** (↵), Show in Gallery, **Continue** (not in Auto), Copy run id; failed: **Retry**, Open run, Copy run id.
Ids `bgrun.open`, `bgrun.stop`, `bgrun.take`, `bgrun.gallery`, `bgrun.continue`, `bgrun.retry`, `bgrun.copy_id`.

## 8. helm mcp

No change: `wait_run` already returns `still_running` after its `timeout_s` and an MCP client runs its own
background. The Assistant tool is `await`'s new `background` arg (features to Assistant and MCP: covered).

## 9. Tests

- web: `assistant-await.test.tsx` (abort → still_running at once; 20 s threshold; a message aborts; background arg),
  drawer tests for the line, chip, card, Continue, toast.
- studio: watch on results, `runEnded` → entry, Auto turn, busy thread waits, Continue, RLS, `running` count.
- pipelines: `run_done` input, background result wording, `runs` on a message.
- contract tests: `tests/test_assistant.py` (grep `await`, `still_running`, `continue`).
- Real user test on dev: an LTX shot in Auto, Stop at 0:30 (instant, the run goes on), the card at its end; a second
  with "let it run".

## 10. Phases

| # | What | Estimate |
|---|---|---|
| P1 | Web: instant Stop (abort the await); ships alone as the fix | 2 h |
| P2 | Contracts 1.169.0, fixtures, contract tests | 2 h |
| P3 | Studio: table, watch on results, `runEnded` card, Auto turn, Continue, count | 5 h |
| P4 | Pipelines: `run_done`, background wording, `runs` on a message | 2 h |
| P5 | Web: threshold, Background chip, message frees it, line, chip, card, toast, menu | 6 h |
| P6 | Design system, full `make test`, real user test on dev | 5 h |
| | **Total** | **22 h** |

## Open points (decided by me, 2026-12-13; the owner may change any)

1. **When a wait moves to the background:** a) 10 s; b) 20 s; c) 60 s; d) never by itself, only when asked. **b**: an
   image run mostly ends inside it, a video never does.
2. **After a run ends:** a) Auto continues, else Continue; b) always continues; c) never, always Continue. **a**: Auto
   already means "go on without asking".
3. **Ends while a turn runs:** a) wait for the turn, then continue; b) join the running turn as a steer. **a**: a steer
   is user words; this keeps them apart.
4. **A stopped wait:** a) result card with Continue, never auto; b) no card. **a**: Stop stops the Assistant, not the
   run, so its end is still news.
5. **"2 running" scope:** a) this chat, a dot on Chats rows; b) every chat. **a**.
6. **Progress of a background line:** a) poll every 5 s while the drawer is open; b) fan run progress into the
   thread's events. **a**: today's probe, no new stream.
7. **"Background when asked":** a) any message while waiting frees it; b) match words ("let it run", "background").
   **a**: no word list to miss; the model still hears the words.
8. **Toast:** a) only when the drawer is closed or minimized, plus the pill dot; b) always. **a**.
9. **Other waits** (job, download, export, media): a) runs only now; b) all. **a**; downloads are next if asked.
10. **Ship order:** P1 first as its own commit (the Stop fix the owner hit), the rest after approval. Kept.

## Decided while building (2026-12-13)

1. **API 1.169.0** written over 1.167.0; plan 79 (feat/slowmo) takes 1.168.0, so only the `info.version` line conflicts at merge. Migration `00095_assistant_runs.sql` (renumber if plan 79 adds one first).
2. **The card's name:** `await` gained an optional `title` ("Shot 2", the model knows what it started); without it, the run's workflow title. The card has no `progress`/`stage`: the tab reads progress from the run itself (open point 6).
3. **No `auto`, `call_id` or `entry_id` columns:** Auto is read from the chat when the run ends (turning Auto off since stops it going on); the entry is keyed `run:<run_id>`. A watch keeps the turn command it was moved in (`next`), as a steer does; the run_done turn is made from it (its settings as they were then).
4. **`continue` on a card = ended and not read.** The card shows Continue only while the chat is idle; in Auto a busy chat starts the turn itself at its end (steers first). A stopped wait never auto-continues; neither do runs that end during a turn that was stopped (they keep Continue).
5. **The running line** shows after the reply of its turn; the card moves to where the run ended (`at`). The wait's own line is hidden once moved ("In the background"); after Stop it reads "Stopped" (faded). Studio stores a moved wait's line as `done`.
6. **Retry** on a failed card sends "Retry <title>" as your message (the Assistant redoes it with its screen), not a raw re-run.
7. **Open** on a done card opens its first take full screen; **Open run** opens the run's session in Create; **Stop run…** asks "Stop Shot 2?" then cancels the run.
8. **Continue** while the chat works: 409 `the chat is busy`; a read or running run: 409 `nothing to continue`; a run the chat does not watch (another user's too): 404.
9. **"2 running"** shows from two runs (one run is its line only, BG2). A cancelled run's card reads "Stopped" with Retry and Open run.
10. **Not built:** the Assistant's `menu`/`press` target `run:<run_id>` (the drawer is not a screen; `await` with `background` covers it); the Chats list's dot for other chats with runs (open point 5); jobs, downloads and exports in the background (open point 9).
11. **Review fixes:** the watch reads its run `FOR SHARE` (waits for a projector ending it, so it never stays running), after skipping a run the chat already watches (no deadlock with the projector's thread lock); Stop rides in the await's result (`stopped: true`), so a stop POST that lands after the results still makes the watch stopped; a message moves only a run's wait (a job's, download's, export's or media's stays a steer, as before); a turn made from steers carries the ended runs like a message; a turn takes the oldest 16 ended runs, the rest wait for the next; a cancelled run's toast and pill read "stopped" (no tone); "2 running" counts `AssistantThread.running`, the list shows the loaded ones.
