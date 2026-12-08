> approved 2026-12-08, built in alpha.13 row 7

# LevelMeter

A stereo LED meter with peak hold and a clip light (`mx-mt`; board docs/mock/MixerBoard.dc.html, MX1, MX3 states, master in MX1 and MX6).

## Anatomy

- **Case** `mx-mt`: 16px wide (master `w`: 22px), pill, `in` well, 1px `t1` 9% ring, 2px padding, two channels (`i`) 2px apart.
- **Segments**: each channel is LEDs 3px tall with 2px gaps; unlit ones `t1` 9%.
- **Level** `i b`: height = level; lit through a fixed gradient so colour marks loudness, not height: `#10b981` at the floor, `#2dd4bf` to 55%, `#f59e0b` from 78%, `#f43f5e` from 94% (0 dB). Set `background-size: auto, 100% (100/level × 100)%` so the gradient stays pinned to the whole meter.
- **Peak hold** `i em`: a 3px bar at the held peak, in the colour of the zone it sits in.
- **Clip light** `mx-led`: 10 × 4 pill 8px above the case, `t1` 10%; `on` `#f43f5e` with an 8px glow once the channel goes over 0 dB.

## Scale

The meter runs beside the fader and shares its dB scale (ChannelStrip): +6, 0, −6, −12, −24, −∞ at 4, 22, 38, 53, 72 and 96% from the top.

## Themes

The LED colours are fixed (they mean level); case and unlit LEDs use `in` and `t1`, so parchment shows a light well.
