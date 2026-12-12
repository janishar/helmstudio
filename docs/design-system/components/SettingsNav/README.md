# SettingsNav

The one Settings page's own nav (plan 62, RedesignHubSystem S1; `SettingsNav` in `web_service/components/hub.tsx`, `.snav`).

- A 232px `s1` panel, radius 24 with a 10 bottom-left, beside the section (the section's side panel beside its column; main scrolls).
- "Settings" in `text-display`; group labels You, AI, Studio (11px 600 `t2`, 0.04em).
- Items 34px, radius 10, 13px 500 `t1b`; hover `s3`; current (`aria-current="page"`) `s4`, `t1` 600. A count at the right in 11px mono `t2`; the Assistant's 8px dot, `ok` when on, `ln` when off.
- You: Account, Appearance, Memory. AI: Assistant, In pipelines, Providers, Plugins. Studio: Users, Hosts, API keys. Anyone not an admin sees You only; the rest are 404.
- Under 768px it is a sideways bar.

The consumer provides the current tab.

- 2026-12-08 (owner: "left panel redesign with icons on the left side"; alpha.12 row 28): a 15px lucide icon before each section, the current one in `a1`: Account CircleUser, Appearance Palette, Memory Brain, Assistant Bot, In pipelines Workflow, Providers Cloud, Plugins Plug, Users Users, Hosts Server, API keys KeyRound. The panel sits 14px clear of the rail (owner: "setting left pannel colides the menus"); it scrolls on its own, not the page (owner: "scroll the left pannel rather the whole screen"; row 31).

- Storage (plan 78, board Storage ST1-ST6; built, `lib/settings-tabs.ts`, `components/hub.tsx`): under You after Memory for everyone, lucide `HardDrive`; no count.
