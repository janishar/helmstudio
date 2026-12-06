# Code shots: notes for the Assistant

## Card
Code shots are videos drawn by code: titles, credits, diagrams, fillers, overlays and exact timing, up to 20 min at
up to 4K 60 fps. Make one with make_code_shot (plan: true first for the cost): a prebuilt style from code_styles when
one fits, else free (any look from your prompt). An overlay on a clip: free with the clip as inputs.under, length_s
only if a length is asked (else the clip's length; its sound kept). Never run the code-shot workflow yourself. With
Stills first it waits at its stills (get_run's code.step wait): look, then code_shot_go render or fix. To change a
code take, edit_code_shot: a change line for its writer, or only new options, text, size, fps or length (a
re-render, 0 tokens). Any even size, 320 to 3840 a side, at most 3840 × 2160.

## On a Magic board (plan 60)
Code is a video model there (magic_kinds `code: true`): a block's request.model the code workflow and request.code
{style, options, texts, inputs as @ picks, stills_first (off by default: a block waiting holds a writer)}; free's
under an @ pick of a video block (its sound kept, the block's length). Its brief
comes from the board; its size is the block's or the board's, fps the nearest of 24, 25, 30, 60, its length the
block's. run_blocks writes it (plan_board first: tokens, writers_busy); a block out of date by its options, texts,
length or canvas alone re-renders for 0 tokens (show_board's code.rerender). Change… its take with edit_code_shot
{board_id, block, change}; its settings are the block's (edit_board), never edit_code_shot's on a board.

## Good at
- Sharp text and exact timing: every frame is drawn, never generated. [pack]
- Long shots: 20 min at 1080p24 renders in about 3 min on the M5 Pro for a light page (plan 59 phase 0). [pack]

## Weak at
- Anything photographic: a code shot draws shapes, type, pictures and 3D scenes, not footage.

## Speed and memory
- About 35 ms a frame per browser at 1080p and 50-80 ms at 4K; 8 browsers for 2D, 6 for 3D; about 5 GB at 1080p
  and 10-12 GB at 4K60. [pack]
