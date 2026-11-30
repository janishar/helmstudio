# Keeping things the same across a board

Only one chain keeps a character, a prop or a place the same from shot to shot:

asset -> sheet -> panel -> the shot's references (or panel 1 and the last as its frames)

1. The asset: a board asset (Character, Prop or Place) with an @handle and a note that holds its look words (shape,
   colours, outfit, age), never the film's style (the Look book holds it). One asset per thing; never two handles for one character.
2. Its sheet: make_views with no views makes one picture of every angle (a character Turnaround, a prop sheet, a
   place sheet), first on the asset's sheet. Look at it; remake it (it keeps the old one as reference) before any
   frame uses it. A sheet is a reference only: an asset that must be a shot's first frame gets a named view ("Front").
3. The panels: the storyboard frame @ picks the asset (refs), so the asset's sheet goes in as the reference of every
   panel. Name the asset with its @handle in a panel's action; the same handle, the same way, every time. A panel
   says the action, line and camera only, never the asset's look again: the asset carries it.
4. The shot: a shot made from the frame (from_frame) takes the assets' sheets and the panels as its references (H3
   References), or panel 1 and the last panel as its first and last frame (MiniMax H3), or the Film panels as timed
   keyframes (LTX). A shot that continues the one before can start from that shot's last frame instead.

Breaking any link breaks the chain: a shot from text alone, a frame with no @ pick, a shot whose pictures are new
ones. Then the character drifts.

Also keep the same:
- The Look book: the film's style words, colours and key picture, once for the board; studio puts them on every
  picture and shot run (a Look change turns those blocks out of date).
- The light per place and scene: the time of day and the light words in the place's note.
- The board's size and fps (from its first shot): every shot at the board's target, so nothing is resized on Send.
- The seed of a picked draft for its final.

When something changes upstream (an asset's sheet, a panel's words or take), the blocks made from it go out of date.
That is the chain telling you what to run again: run those, not the whole board.
