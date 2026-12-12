> approved 2026-12-08, built in alpha.13 row 7

# MixerPlayhead

The Mixer's playhead (`mx-ph`; board docs/mock/MixerBoard.dc.html, MX1, MX5, MX7): a glowing rose line over the ruler, sections and tracks.

## Anatomy

- Line: 2px `#f43f5e`, full height of the tracks panel, `margin-left:-1px`, glow `0 0 10px rgba(244,63,94,.55)`, z 4 (over pills, under popups).
- Head `::before`: a 10px (border-box) `#f43f5e` dot with a 2px white ring at the top (4px down), shadow `0 2px 6px rgba(244,63,94,.5)`; centred on the line exactly: `left:50%` + `translateX(-50%)`, at every zoom and scroll. The playhead (line and dot) shows at 0:00 and hides only once it scrolls under the track names and M S (class `phu`; owner, 2026-12-09).
- The pills left of it draw their bars brighter (StemWaveform, played).

## Behaviour

Playback moves it; the transport shows the time (`mx-tm`, "0:48 / 3:12"). Zoom (TimelineTools' `tl-zf` in the player bar, ⌘ + wheel or pinch at the pointer, ⌘− ⌘= ⇧Z) keeps it still on screen; playing past the view's edge pages the view.

## Themes

The same rose in every theme (parchment too): it is the one colour the tracks never use.

## Snap target (alpha.16 row 3; MixerBoard MX11b; drawn, not built)

Clips, trims and range edges snap to the playhead (and to clip edges) while snapping is on; the `a1` snap line is drawn
over the rose line, the dot still on top. See TimelineTools "Mixer snap".
