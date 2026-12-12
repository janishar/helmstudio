# Plan 78 · Storage: disk use on one Settings screen

[← Plan index](../README.md)

Owner, 2026-12-09: "next release feature a total disk usage data in the setting"; 2026-12-13: "do 2" (alpha.16 row 2).
Boards first: this doc, its index row, the release row, the board Storage and the design system. No service code
until the owner approves the frames.

**Status:** Board approved (owner, 2026-12-13: "approved"); building on `feat/storage` (API 1.167.0).

**Verdict.** Settings › You › **Storage**. Everyone sees their own takes by kind (sizes and counts from the database).
An admin also sees the host's disks (free of total, helmstudio vs other), one bar by kind (Models, Takes & media,
Database, Caches, App) and a row per kind; Models opens to the biggest models (linked ones tagged with their drive)
and the folders in the models folder no model owns. The runner measures its host (it is a host process on a Mac, so
it reaches the models folders, its caches, the app's envs and the VM disk), publishes the result on its hosts entry,
and re-measures on Measure; studio adds the database and the takes. One read route, two admin actions (Measure,
Clear caches). No deletes on this screen: menus jump to Models and Gallery. About **22 h**.

## 1. Today

| What | Where | Fact |
|---|---|---|
| Models folders | `runner_service/config.py:53`, `core/folders.py` (plan 40) | `HELMSTUDIO_MODELS` (default `~/GenAI/models`), a list of roots from host settings; the owner's T9 models are symlinks inside it |
| Model sizes | `runner_service/core/models.py:381,533`; registry `variant.bytes`, `copies[]` | `stat()` follows links, so a linked model counts as if local; free/total per root via `shutil.disk_usage` (`models_disk(s)` on the hosts key) |
| Takes | `studio_service/migrations/00005_gallery.sql` | `takes.bytes`, `kind` (image, video, audio), `source`, `owner_id`, soft `deleted_at`; poster, thumb, svg and score sizes in jsonb `{key, bytes}`; LoRAs `loras.size_bytes` |
| Objects | `deploy/docker-compose.yml` (SeaweedFS, volume `seaweeddata`) | keys under `u/<owner>/` (uploads, runs, audio, exports, frames, thumbs); no per-user usage route |
| Database | Postgres 18 alpine, volume `pgdata18a` | nothing reports its size |
| Caches | `runner_service/config.py:69-70` | `RUNNER_CACHE` (`~/.cache/helmstudio-runner`: `hf-xet/` emptied after each download, model hashes, LoRA copies up to `RUNNER_LORA_CACHE_GB` 20) |
| Mac app | `desktop/src/stack.ts:17-37,109-125,443` | `HELMSTUDIO_HOME` (`~/Library/Application Support/helmstudio`: venvs, python, logs), VM `~/.helmstudio-vm` (cap 60 GB, `stack.json`); `freeDisk()` already uses `statfs`; `docker system df` for prune |
| Roles | `web_service/lib/settings-tabs.ts` | You for everyone; AI and Studio admin only |

Measured on the owner's Mac, 2026-12-13 (the board's numbers): internal 229 GB free of 994 GB; ALI T9 409 GB free of
1 TB; models folder 364 GB real (of which 92 GB in 4 folders no model owns: `localllm`, a 32B MLX chat model, `vr`,
a GGUF) and 370 GB in 39 links to the T9 (LTX-2.5 82.6 GB the biggest); VM 15.0 GB; runner envs 2.6 GB; app home
4.1 GB; runner cache 0.4 GB; app bundle 0.6 GB; `~/.cache/huggingface` 2.0 GB (not the app's, see open point 5).

## 2. Design

### Who sees what

| | User | Admin |
|---|---|---|
| Your takes by kind (count, bytes) | ✓ (ST3) | ✓ (inside Takes & media, all users) |
| Disks, Models, Database, Caches, App | | ✓ (ST1, ST2) |
| Measure, Clear caches | | ✓ |
| Show in Finder | | Mac app only |

### The numbers

| Kind | Measured by | How | Cost |
|---|---|---|---|
| Disks | runner | `shutil.disk_usage` per volume holding a models root, the cache, the app home; name from the mount (`/Volumes/<name>`, else "This Mac") | instant |
| Models | runner | per root, each top-level folder: `lstat` walk (no link following) for real bytes; a link counts on its target's volume (unplugged: the registry's last bytes, tagged); folders mapped to registry models by `files`/`variant_files`; the rest is "Not helmstudio's" | a walk of ~700 GB of large files, seconds (few files) |
| Takes & media | studio | `SELECT kind, count(*), sum(bytes) FROM takes WHERE ready AND deleted_at IS NULL [AND owner_id]` plus the jsonb poster/thumb/svg/score bytes as "Thumbnails"; LoRAs under Models | one query, row-level security for a user |
| Database | studio | `pg_database_size(current_database())` | instant |
| Caches | runner | walk `RUNNER_CACHE` minus the hash files (LoRA copies, download leftovers) | small |
| App | runner | the Mac app's home (`HELMSTUDIO_HOME`: envs, python, logs), the VM disk's allocated blocks (`st_blocks × 512`, not its 60 GB cap), the app bundle; the desktop passes `HELMSTUDIO_VM` and `HELMSTUDIO_APP` to the runner | small |

Totals: the kind bar is helmstudio's bytes on all drives; each disk bar is helmstudio vs other vs free on that drive.
Takes live inside the VM on the Mac app, so App's VM figure is shown net of Takes & media and Database (no double
count). Decimal GB, as Finder.

### When

- The runner measures at start, then when asked; the result (with `measured_at`) rides on its hosts KV entry, under
  `admin` (admins only), so the page reads it at once.
- Opening Storage asks for a measure when the last is over 1 h old; Measure asks now. A measure is long work: 202,
  then the hosts entry updates (SSE as today); the page shows ST4 until it lands.
- Studio's numbers are read live on each GET (both are one query).

### API sketch (contracts first)

```
GET  /v1/studio/storage                      -> Storage
POST /v1/studio/admin/storage/measure        -> 202  {host?}
POST /v1/studio/admin/storage/clear-caches   -> 202  {host}

Storage {
  measured_at?, takes: {kinds: [{kind: video|image|audio|thumbnails, count, bytes}], bytes},   # the caller's, or all for an admin
  database_bytes?,                                                                               # admin
  hosts?: [{host, disks: [{name, root, total_bytes, free_bytes, app_bytes, connected}],          # admin
            models: {bytes, here_bytes, linked: [{disk, bytes, connected}],
                     top: [{model, variant, title, bytes, disk}], more: {count, bytes}, other: {folders, bytes}},
            caches: {loras, downloads}, app: {home, envs, vm, bundle}, measured_at}]
}
```

- Messages: `cmd.runner.storage.measure`, `cmd.runner.storage.clear` (runner subjects as the others); the result on
  `registry.schema.json` `$defs/host.admin.storage`.
- Assistant and helm mcp: `storage` (read, as the page shows the caller) and, for admins, `clear_caches`.

### Menus (ContextMenu; ⋯ and right-click)

| Row | Menu |
|---|---|
| Models | Open in Models |
| A model | Open in Models, Show in Finder (Mac app) (no delete: decision 12) |
| Not helmstudio's | Show in Finder (Mac app) |
| Takes & media, a kind | Open in Gallery (filtered to the kind) |
| Caches | Clear…, Show in Finder (Mac app) |
| App | Show in Finder (Mac app) |
| Database | none |

### Board and design system (done in this plan)

- Board `docs/mock/Storage.dc.html` (the redesigned Settings look of RedesignHubSystem; linked from Settings.dc.html):
  **ST1** admin, Mac app, Caches menu; **ST2** Models and Takes & media open, a model's menu; **ST3** a user;
  **ST4** measuring; **ST5** Clear caches?; **ST6** ALI T9 not connected, in a browser.
- Design system: new StorageBar; SettingsNav (Storage under You), SettingsSection (Storage), RowList (size rows),
  ContextMenu (Storage rows), README index.

## 3. Work

### W1. Board and design system (≈ 3 h; done 2026-12-13)

### W2. Contracts (≈ 1.5 h)

`openapi.yaml` (the three routes, `Storage`), `messages/` (the two commands), `registry.schema.json`
(`host.admin.storage`); `make contracts-check`, `make gen`.

### W3. Runner (≈ 4 h)

`core/storage.py`: disks, the lstat walk per root with link and unplugged handling, folder-to-model mapping from the
registry, caches, app paths; publish on the hosts entry; the measure and clear commands (clear: LoRA copies and
`hf-xet` only, never hashes or models). Tests with a temp tree (a real folder, a link to another tmp volume, a dangling
link, an unknown folder).

### W4. Studio (≈ 3 h)

`api/studio/storage.go`: the GET (takes by kind under `WithUser`, all for an admin; database size; hosts' storage for
admins), the two admin routes relaying to the runner (202). Go DB tests.

### W5. Desktop (≈ 1.5 h)

Pass `HELMSTUDIO_VM` and `HELMSTUDIO_APP` to the runner; a `helmDesktop.showInFinder(path)` bridge call.

### W6. Web (≈ 5 h)

`storage` tab under You in `settings-tabs.ts`; the section (Disks, the kind bar, RowList rows, open rows), ST4 shimmer,
the menus, Clear caches dialog, the ST6 states.

### W7. Assistant and helm mcp (≈ 1.5 h)

`storage` and `clear_caches` tools.

### W8. Docs (≈ 0.5 h)

Design-system pages from "not built" to built, the release row, this plan's "Left open".

### W9. Gates and the real user test (≈ 2 h)

Touched services' `make test lint`, `make contracts-check`, the contract tests for the new routes, then the full
`make test` once. On dev, the owner watching: open Storage, Measure, open Models, Clear caches.

## 4. Checks

- A linked model counts on its drive, never twice; unplugged shows its last size, tagged.
- The VM figure is its allocated size, not its cap, and does not double count takes and the database.
- A user sees only their takes (another user's are never summed); an admin's admin parts 404 for a user.
- Clear caches never touches model files or hashes.
- The page never scrolls for the user view; the admin page scrolls in its own column (not a dialog).

## Decided by the owner (2026-12-13)

Owner, on the Storage board with these defaults listed: "approved"; ST2's model menu drops "Delete…" (frame and
ContextMenu note redrawn).

1. One **Storage** item under You for everyone; admins see more.
2. Decimal GB, as Finder.
3. Models linked on another drive count in the total, tagged with their drive.
4. Folders in the models folder no model owns: a dashed "Not helmstudio's" row, admins only, Show in Finder only (no delete).
5. `~/.cache/huggingface` hidden.
6. Clear caches clears only the LoRA copies and download leftovers, never the model hashes.
7. A "Deleted, not yet freed" line only when there are some.
8. Mix renders are counted inside Audio.
9. Measure when Storage opens and the last count is over an hour old, plus a Measure button.
10. Per-user totals for admins: later (not now).
11. One section per host, this Mac first.
12. No deletes from this screen: menus jump to Models and Gallery.
13. The frames stay in their own board (`Storage.dc.html`).

## 5. Open points (defaults)

1. Where: one **Storage** under You for everyone (admins see more) | You for users and a second item under Studio for
   admins. Default: one item under You.
2. Units: decimal GB (Finder) | GiB. Default: decimal GB.
3. Linked models (T9) in the helmstudio total: counted, tagged by drive | left out, shown apart. Default: counted.
4. Folders in the models folder no model owns ("Not helmstudio's", 92 GB here): show as a dashed row | hide.
   Default: show, admins only, Show in Finder only (no delete).
5. `~/.cache/huggingface` (2.0 GB here; shared with other tools, the app sets no `HF_HOME`): show | hide. Default: hide.
6. Clear caches scope: LoRA copies and download leftovers | also model hashes (forces hours of re-hashing). Default:
   the first.
7. Deleted takes not yet swept: a "Deleted, not yet freed" line | counted out silently. Default: the line, only when
   over 0.
8. Mixes: their renders are audio takes, counted in Audio | a Mixes row (needs a take source for renders). Default:
   in Audio.
9. When to measure: on open when over 1 h old, plus Measure | a timer every N min. Default: the first.
10. Per-user totals for admins (who uses most): now | later. Default: later.
11. Several hosts (an NVIDIA box): a section per host, this Mac first | a host chip. Default: a section per host.
12. Deletes from Storage: none, menus jump to Models and Gallery | delete here. Default: none.
13. Board file: its own `Storage.dc.html` in the redesigned look (Settings.dc.html is the old pre-redesign page and
    its CSS clashes) | frames inside Settings.dc.html. Default: its own file, linked from Settings.dc.html.

## Total

W1 3 + W2 1.5 + W3 4 + W4 3 + W5 1.5 + W6 5 + W7 1.5 + W8 0.5 + W9 2 = **22 h**.
