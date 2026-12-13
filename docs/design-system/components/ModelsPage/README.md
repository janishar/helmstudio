# ModelsPage

Models and its dialogs (plan 62, RedesignModelsSystem M1–M17, RedesignHubSystem S5–S7; `components/models/`).

- PageHeader: Models · LoRAs, search, Host as a chip, a "Downloads N" chip only while downloads run (its menu: each download with host, percent and Cancel download), "Folders N ⌄". No legend: each presence dot says its state on hover. "No models yet · Open Hosts".
- A model's variants as RowList rows with their ⋯ (Download…, Delete…); Add-ons as dashed rows (name, add-on tag, part, size, hosts) with ⋯ only.
- **Variant panel**: title and ⋯, the folder, a status line ("fake · present · 1 MB"), Components one line each, On disk, Licence ›, Copies on host numbered with used; the foot by state: Download and Delete…, Cancel download under a bar, Show in Finder, the failed line. Target host only on All hosts.
- **Download** dialog: host · size · free, folders as chips with ✓, the path, Licence ›, the Gated line, Accept licence with its tag in the foot. **Licence** dialog: the text, its source with Copy; Accept from Download, Close from the panel.
- **Delete** dialog: one line ("Frees it on host. Shared parts stay."; the folder on hover), the copies' note behind (i), Cancel and a danger Delete.
- **LoRAs**: Yours · Shared with counts, the quota (i), search and Upload .safetensors on one line; "Delete X? · Takes keep it in their settings.", "Delete X from host? · Removed for everyone on host".
- Run on (M15) is MenuRow.
- **Licence line on the card** (plan 69, board RedesignModelsSystem M21, not built): a family head may carry its
  licence in `sub` at the right ("CC BY-NC 4.0 · creators may sell songs"); the side panel's Licence row keeps the
  short name ("CC BY-NC 4.0 ›"). A tag `Mac · experimental` on a variant whose Mac path is unvalidated upstream.
  A pack's extra download (YuE2's Covers, SheetSage2) is an Add-on row. Built (plan 81, AceMusic AM3): ACE Music's card
  shows its one licence's title on the card's line (t2, 12px); other cards as before ("Licence per variant" when several).

### Model off (alpha.14 row 5, plan 70; RedesignModelsSystem M18–M20)

- **Off is per user, per model.** An off model stays listed, last, its header and variant rows at 50% opacity (full on hover or pick), its cube greyed, and an **Off** tag (`tg` on `s5`, `t1` text, kept at full opacity) after its media tag.
- **Variant panel**: its first row is "On" with a Toggle (`sw`, `role="switch"`), for every user; the title carries the Off tag while off.
- **Off n** chip in the header, before Folders, only when n > 0; pressed (FilterChips pressed look: `s5`, `ln` ring, ×) lists only off models.
- Variant menu and the panel's ⋯: **Turn off** / **Turn on** after Open (ContextMenu); header "<Title> · Off" on an off model. Download and Delete stay as they are.
