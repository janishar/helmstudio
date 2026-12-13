# TempoKey

The BPM · Key · Time group chip and its popup, and the Auto switch that hands a value to the plan.

- The chip is one composer chip (`chip sq bevel`) for three settings; it shows the values alone: "90 BPM · A minor" (time when not 4/4). On a model without them (MiniMax Music 3) it greys in place as "BPM · key" (Chip), so the preview shows it on ACE-Step 1.5 · 2B, as in 2d.
- Its popup is a `pop` (`radius-pop` with a `radius-pop-tail`), 320px: BPM with its value in `mono` and a slider (`accent-color` `a2`), then Key and Time as choices (`opt a2`; pressed rings `a2`), More… for the rest.
- Auto row (`sw-row`): "Auto" and a 12px `t2` line ("The plan picks all three") beside a `sw a2` switch. Length's popup (2c, 8g) is its label with the clock ("6:30") at the right, the slider, and the Auto row with no line; no number box. Its range: MiniMax Music 3 up to 5 min, YuE2 0:30 to 12:20 (CreateMusicSound 8g, plan 75).
- The last row is the "All settings" link chip (`hs-link`, › last).

The consumer provides the values, which Auto is on and the handlers.

## ACE Music (plan 81)

AceMusic AM1c: the same chip and popup; Key adds Auto beside the keys and Time adds Auto. Sent as `bpm`, `key`, `time_signature`; Auto leaves each to the model's plan.
