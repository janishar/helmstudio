# SetupSteps

Setup steps on a settings page (`apage`; assistant/page.tsx, hub.tsx): numbered steps `stp2`, the status pill `stp`, the switch `sw` and the summary `sum2`.

- Step `stp2`: 12px 600 `t2` with its number in a 20px `s4` disc (`t1`, 11px), 8px apart; each step's line under it is `line`.
- Status `stp`: a 2/9px pill, 11px 600, one line, in the state's tone (the consumer sets the colour and a tinted ground: ready, needs setup, off).
- Mark `lgp` (Hub): 32px, 10px corners, the green gradient `#d8f58c` → `#3c9a2e`, white glyph, raised.
- Switch `sw`: see SettingsSection.
- Summary `sum2`: 12/18px padding, 14 / 6 corners, `s1`, display 14px 700 with a 12px `t2` sans line after it.

The consumer provides the steps, the state and its tone. Words are examples.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. Setup states for the Assistant model and plugins follow RedesignHubFull H1–H5, H12: a side panel with key states (Checking…, Couldn't read key + Retry, Ready).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Mac app first open (P10): "Setting up", "Step N of 6 · about N min left", the rows, Show log; "Step N failed" with the log and the rows full width. See DesktopScreens.
