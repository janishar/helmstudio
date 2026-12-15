# SettingsSection

A section on a settings page: Hub, Assistant, the providers and agents pages (`apage` with `panel sec`; assistant/page.tsx, admin/agents.tsx, hub.tsx).

- Page `apage`: title `pt` (display 22px 700, 0.01em), a two-column grid `pgg` from 1024px wide (one below), columns `pgc` 16px apart.
- Section `sec`: a `panel`, 16/18px padding, parts 12px apart.
- Head `pgh`: the title `h2` (display 16px 700), then a link chip ("Plugins ›" with its glyph; Chip › Link chip), never an underlined link. (`byadm`, an 11px 600 `t2` pill on `s3`, is styled in the code but not used yet.)
- Lines: `line` 12px `t2`; `sub` a 12px 600 0.04em `t2` sub-head; `fine` 11/15 `t2`; `warn` 12/17 amber `#f2c14e` (a literal in the code).
- Fields `fl`: label 12px `t2` over a `.in` field, 6px apart; `g2` puts two side by side 8px apart, `g4` four from 768px.
- Save row `sv`: Cancel (a 34px bevel chip) and Save (the `key` at 34px, 0 18px, 13px), pushed right.
- Switch `sw` (Hub): 44×26, a 20px `t2` knob on `s1` with a 1px `ln` ring; on is `a1` with an `on1` knob; 0.55 disabled.
- One editor at a time (Hub › Assistant, Hub › In pipelines; alpha.9 row 18): a card shows its values read-only with an Edit (a 30px bevel chip in its `pgh`; Model's says Change). Edit opens that card's editor as a dialog (kit `Modal`, 560px; see Editors as dialogs below); opening one closes any other on the tab. Cancel, Save, × or Esc closes it; what was not saved is dropped (Cancel's meaning: the next Edit opens on what is saved). Focus moves into the editor. Instant switches (Tools, Skills) stay switches.
- Your own switches (Hub › Assistant's Model card): a `sub` head "With your Claude subscription", then `sw` rows "Name my sessions" and "Run my pipeline steps", each with a 12px `t2` sub-line; off by default. Offered only while the Assistant runs on the caller's own Only-you provider; otherwise disabled with a `fine` reason under them ("Pick Your Claude subscription as the Model to use these.").
- A shared editor that leaves the caller's own choice out ends with a `fine` note pointing to where it lives ("Each user may name their own sessions with their own subscription, in Assistant.").

- The Mac app's Settings window (alpha.9 row 20; Desktop frame 12) uses the section as is in its own CSS (desktop/src/ui/setup.css: `sec`, `pgh`, `fine`): number Fields with a `fine` help line that ends with the range this Mac allows; one Save for the window, with its consequence beside it ("Saving restarts the VM.").

The consumer provides the fields and the save handler. Words follow the content rules: say what it does, then where it sends.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. One Settings page (RedesignHubSystem S1–S4, S11): You (Account, Appearance, Memory), AI (Assistant, In pipelines, Providers, Plugins), Studio (Users, Hosts, API keys), each with a count; non-admins see You only. Editors open as dialogs (HubFull); the password is a dialog; Sign out sits under Account.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `/settings` with SettingsNav; /hub, /system, /admin, /assistant and /plugins redirect to their tab; each section on its own PageHeader (the Assistant's on switch in it).
- Account: the password is a dialog (Current, New, Confirm, Change; errors under each field, the server's above the footer); Sign out under Account. Memory moved to You.
- **Assistant** (S2, S3, H1–H7): Model setup, Auto mode and Context open as dialogs over the cards (Model opens by itself until set up, closable); short card lines; Tools and Skills rows with their menu. Model panel: Who as two columns of one-line picks (letter tile, name, Personal / plugin / remote / local), Key and Model as plain section names; key states (✓ N models, Couldn't read key · Retry, Couldn't load models · Retry); Your Claude subscription: Key "None needed · your Claude login", Running :8420 / Starting… / Couldn't start · Try again, Bridge token (i), Personal use only (i) and Terms; foot Cancel and Save.
- **In pipelines**: two cards (Pipeline steps, Session names) with Edit and ⋯, editors as dialogs; the caller's two switches.
- **Providers** and **Plugins** as RowList; a provider's editor (H8), a dialog: title with the on switch and ×, Preset (i) and Docs, Local server | Remote seg, Name, Title, Base URL, Key, Models, then Key file · In flight · Timeout; the key one status line (Found, Missing, Checking…, Refused, Couldn't check, Not writable; the path; ⟳); Models · N found · ⟳, each model one line (tick, id, custom, thinking seg, Always or —, ☆ default). A plugin's panel (H11): tags (kind or Pack, Personal, N styles, state with host on hover), description behind (i), "Personal use only" pill, Not running with Try again and Copy start command, ✓ Added with Open in Providers and Open Assistant.
- **Users**: a full-width table, New user as a dialog, row menu; a reset password shown once with Copy. **Hosts**: no side panel; Running and Queued chips; card menu; Settings… a dialog (Memory budget, After run seg, Idle, Envs); `?host=` opens it. **API keys**: Active · Revoked with counts; New key a dialog; "Revoke X?" short dialog.
- Confirms sit in the Modal foot with a danger button.

### Editors as dialogs (alpha.12 row 29)

Owner, 2026-12-08: "make setting righ pannel with come on extra config as dialogs, the ui shifts a lot other wise".

- An editor that opens on demand (Assistant: Model setup, Auto mode, Context; In pipelines: Default model, Session names) is a kit `Modal` (560px), never a side panel: the page never reflows.
- The dialog's accessible name is the editor's ("Model setup", "Auto mode editor", "Context editor", "Job editor"); its title the card's ("Model", "Auto mode", "Context", "Default model", "Session names" with its (i)). The body has no second title; its `sec` drops the panel padding.
- The editor keeps its fields, validation and its own Cancel and Save at its foot. Escape, × or the backdrop closes it, dropping what was not saved; focus moves to its first field and back to Edit on close.
- Providers' editor and API keys' New key are dialogs too (owner, 2026-12-08: "in poupup"); the page keeps no side column. Providers: a row's click, its Edit… or Add provider opens "Provider" (title the provider's, or Add provider; the Enabled switch before ×); the models list scrolls in its own 200px pane, so the dialog fits 1440 × 900. API keys: a New key button in the header opens "New key" (its (i), the command, Copy command, Shown once, who holds which key).
- Plugins' detail stays a side panel: a details view of the picked plugin, not an editor.

### Width, Assistant page and Plugins rows, 2026-12-08 (alpha.12 rows 28, 31)

- Settings pages are at most 960px wide (owner: "make max width it streach to whole width which does not look good").
- The Assistant page's cards go one column when narrowed (`@container` 640px); the cache bars are flexible (owner: "ui").
- Plugins rows (owner: "clutered", "looks very basic now"): the kind's glyph alone, 18px in the kind's colour, top-aligned by the title (skill `#b9a3ff` BookOpen, model provider `#ff9a6e` Bot, assistant tools `#7fd8a8` Wrench, code styles `#8cc4ff` Code2); then the name, kind tag and status on one line; one truncated line of the plugin's description. Version, source and Address are in its details panel.

### Waveform (plan 76, board WaveformLook W1; built: `components/settings.tsx` `WaveCards`)

Appearance, under Theme: a second radio group, legend "Waveform · this device", two cards in the theme cards' look
(`s2`, 16/16/16/6, the `a1` ring and check when picked), each painted in its look in `a2`: "Wave" (the default, first)
and "Bars". Applies at once, kept in this browser as the theme is; every real waveform (Create's player and variation
cards, the Timeline's and Magic's audio, the Mixer's pills and Inspector) follows it.

### Storage (plan 78, board Storage ST1-ST6; built: `web_service/components/storage.tsx`)

You › Storage: the PageHeader "Storage" with when it was measured ("2 min ago") and a Measure chip (`RefreshCw`;
admins); a Disks card (two disk cards side by side), the kind bar card, then the kinds as RowList rows (StorageBar).
A user sees only "Your takes" and its rows, no Measure. Clear caches is a short Modal ("Clear caches?", what goes with
its size, Cancel and a danger "Clear 0.4 GB"). "Measuring…" with a spinner replaces the time and Measure while a host
measures (read again every 2.5 s); the page asks for a measure on open when the last is over an hour old. A user's
header says "Just now" (read live).
