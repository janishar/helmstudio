# yue2 gotchas

Measured 2026-12-09 (M5 Pro 64 GB, torch 2.15 MPS, transformers 5.23, yue2-infer 0.1.6 at upstream 1116bea;
`tests/test_yue2_golden.py`, phys_footprint per node; plan 69, Phase 0 and Phase 3 results).

- **Upstream's package, in the shared env.** `yue2-infer` is the `yue2` extra (a git source pinned by commit);
  `[[tool.uv.dependency-metadata]]` in pyproject drops its exact pins (torch 2.14.1, transformers 4.57.6, numpy
  2.2.6...) so it rides on the runner's. No shim, no patch (phase 0). Sync all four extras: `uv sync --extra torch
  --extra revoice --extra seedvr2 --extra yue2` (uv sync is exact).
- **Same song as one YuE2Pipeline call.** The pack calls upstream's own pieces in the pipeline's order
  (generate_tokens for the plan and the semantic tokens, nar.synthesize, the VAE's decode_tiled at 1,024 frames, as
  the pipeline at its 24 GB default budget). The golden `song-s831001` (upstream's examples/song.json, Plan full) is
  bit-identical through the runner: the same score, the same PCM hash. Each token phase reseeds its own generator
  with the seed (the sampler draws on the CPU on MPS) and synth draws its noise on the CPU, so no generator state
  crosses stages (unlike MiniMax Music 3).
- **Goldens only on torch 2.15.** A 2.14.1 run splits from 2.15 at a near coin-flip token (phase 0): not a reference.
- **Loading.** The model loads from the package (`YuE2ForCausalLM.from_pretrained`, bf16), never the folder's
  `modeling_yue2.py` (no remote code); the VAE as `YuE2VAE.from_pretrained(decoder_only=True)` in float32. The pack's
  own `load_component`. No hash check at load (upstream's `verify_hashes` reads 7 GB): the runner checks downloads.
- **Caps, not a length.** The plan stops at 5,500 ABC tokens and the song at 18,500 semantic tokens (12:20):
  model.yaml `sampling`, over upstream's 4,096 / 9,000 (owner, 2026-12-09: the maximum limits as tested; 3,622
  characters sang 7:19, neither cut, 15.7 GB). A cap hit still makes a take; the runner logs `<node>: cut at cap
  (abc|semantic, N tokens)`. The lyrics box caps at 4,000 characters. A Length (`compose.seconds`, plan 75) lowers
  the song cap for one run to `min(round(seconds × 25), 18,500)` (`with_length`); `plan_budget` and the progress
  estimate use the lowered cap, so a short Length leaves the plan more room. Auto (0) keeps 18,500. Past about 6 to
  6.5 minutes the words turn muffled (plugins/long-songs), so a Length of 6:30 or less keeps them clear.
- **One context.** Prefix (instruction, style, lyrics), plan and song share 24,576 tokens, and upstream refuses a prefix
  + budget over it. The song keeps its 18,500; the plan gets what is left, up to 5,500 (`plan_budget`). Lyrics leaving
  less than they need (about one plan token a character) are refused before the weights load: "Lyrics too long for
  YuE2". 4,000 English characters pass; 4,000 CJK characters do not (6,473 prefix tokens).
- **Cancel and progress.** generate_tokens asks `cancelled()` before every token (the cancel point) and calls
  `on_token` after it (a progress step: "planning" of the plan's budget, "singing" of the score's nominal length × 25, else the
  lyrics' estimate); synth asks before each half step and reports each step; decode reports and checks each tile.
- **Instrumental** is upstream's skill flow (scripts/instrumental.py `run`): plan from the style and the section tags
  only, move every Vocal note to Ins (vendor/instrumentalize.py, MIT, Vocal wins an overlap), then sing that score with
  "Instrumental, …, no vocals, no singing, no choir, no spoken words." and the score's section tags as the lyrics. Not
  guaranteed voice-free (upstream says so).
- **A wired `score`** (compose's optional Text input: covers and score edits, phases 4 and 5) is upstream's `abc=`
  request: no plan is run; Plan must be Full or Melody; over 5,500 tokens it is refused. Full sings as Melody when the
  score has no chords (a melody-only transcription); with Lyrics empty it is sung as an instrumental (the Vocal → Ins
  move).
- **Covers' transcription** (phase 4): SheetSage2 runs in its own env (`envs/sheetsage`, Python 3.11, torch 2.8:
  `make sheetsage`) as a child of the transcribe stage, on the CPU (4 threads; MPS takes 41 GB for the same bytes),
  offline, `ffmpeg` from the runner's on PATH. Its weights are the Covers add-on: SheetSage2 with MERT-v2-FullSong in
  `SheetSage2/MERT-v2-FullSong` (one folder, so presence counts both). Never fp16 (breaks its decoding).
- **Times** (a 68 s song, cold, loads included): compose 96 s (plan 566 tokens, song 1,693), synth 35 s, decode 3 s,
  134 s in all (about 2x real time); upstream's own call 113 s.
- **Memory.** Components 7.25 GB declared (model 6.76 bf16, VAE 0.49 fp32). Peaks per node: compose 8.95, synth 8.96,
  decode 13.15 GB; whole process 14.2 GB. Decode's 5.9 GB above is its float32 tiles (1,024 frames, 41 s), flat in
  length; synth grows with the song (15.2 GB in all at 6:00, 15.7 at 7:19), so its peak_gb is the 12:20 cap's worst
  case on the line through 127 s and 439 s (7.4 + 0.019 × s: 21.4 GB in all). compose's KV cache is sized for the
  whole budget (up to 2.8 GB at 18,500, twice with CFG).
- **CUDA untested**: upstream's baseline (24 GB, bf16); no NVIDIA host to run it on.
