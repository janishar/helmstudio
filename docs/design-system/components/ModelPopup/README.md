# ModelPopup

The model chip's popup (owner 2026-11-27: MiniMax Music 3 is Music's default): what a pick greys, the Auto chip and the time estimate on Generate.

- The model chip is a composer chip (`chip sq bevel`) showing the model's name. Its popup is a `pop`, 320px, headed "Model" (`heading`); each model is a `mi` `menuitemradio` with its name and one `small` line on what it is for, its speed and memory; the picked one is `s4` and 600. Music lists **ACE Music** first (the default since plan 81, owner 2026-12-13), then MiniMax Music 3, YuE2 and ACE-Step 1.5 · 2B turbo, XL turbo, XL sft for fast drafts and edits (AceMusic AM1b). ACE Music Cover and ACE Music Retake follow ACE Music in the list (AM1e, AM1f), YuE2 Cover follows YuE2 (not in the Mac app); the default's `small` line reads "Default" (built); a take's Cover… still opens YuE2 Cover (in the Mac app, without YuE2 Cover, ACE Music Cover). Sound lists Stable Audio 3 · SFX, then MMAudio · large. The last row is "All settings".
- A pick changes only what that model can do: the chips and tiles it cannot use stay in place, greyed (`aria-disabled`, 0.45), with "Not on <model>" in their `title` ("Not on MiniMax Music 3"). The strip's Repaint, Cover and Extend grey the same way.
- Auto (`chip sq bevel` with a 14px cpu glyph, stroke 1.75): where it runs; "Run on: Auto picks a free machine" on hover.
- Generate (`key video hs-key`: audio work is `a2`) shows the time estimate under the word in `mono` before you press it: "≈ 2:30 per 30 s · 26.6 GB".

The consumer provides the models of the kind (first is the default), the picked one, what each cannot do and the estimate.
