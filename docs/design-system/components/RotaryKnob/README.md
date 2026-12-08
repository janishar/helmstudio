> approved 2026-12-08, built in alpha.13 row 7

# RotaryKnob

A small arc knob for pan and effect amounts (`mx-kn`; board docs/mock/MixerBoard.dc.html, MX1, MX3 strips, MX4 Comp and Reverb popups).

## Anatomy (40px)

- **Track**: a 270° arc, radius 15.2, from bottom-left (135°) over the top to bottom-right (45°), `t1` 12%, 3px, round caps.
- **Value arc** `va`: `a1`, 3.5px, round caps. Bipolar (pan): from the top centre toward the value, left or right; none at centre. Unipolar (amounts in MX4): from the start of the track.
- **Dome**: an `s3` disc r 11.2 with a 1px `ln` ring, under the radial `#mxdome` shine (white 28% top-left to black 32%).
- **Pointer** `va`: `a1` 2px line from the centre to r 8.2 at the value's angle, a 1.6 `a1` hub dot.
- **Glow**: `.mx-kn .va` has `drop-shadow(0 0 3px a1 65%)`.
- **Readout** `mx-kv`: mono 700 10px `t1b` under it: "C", "L12", "R18".

## Behaviour

Angle = −90° + 135° × value (value −1 to 1): centre points straight up, full left or right sits at the arc's ends.

## Sizes

40px in strips; 44px in effect popups (`mx-kc`, label in mono 9px caps over the knob, value under it).

## Themes

All tokens: `a1` and its glow follow the theme; parchment's `a1` is the brick red on the white strip.
