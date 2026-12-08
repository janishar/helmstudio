# Unlimited-SVG (To SVG): notes for the Assistant

## Card
To SVG redraws one image take as an editable SVG: shapes, paths and real text, few of them. Best on logos, icons,
title art, flat illustrations and diagrams; photos work but come out heavy and painterly. Use it before a code shot
that draws, cuts, morphs or recolours a logo or a title (the Vector style animates it). No prompt: run_workflow
`to-svg` with the take as `to_svg.source` and Detail `exact` (logos, text) or `loose` (photos, art). The take is an
image with `format: svg`; its picture is a PNG poster, its `.svg` beside it.

## Good at
- A flat logo: 171 tokens, 5 s on the M5 Pro, every shape exact (a circle, a triangle, a door). [pack]
- Gradients on simple scenes: a 768×512 test scene came back as 12 shapes with its sky gradients. [pack]
- Real text and clean edges (the model card: logos, icons, CAD, diagrams, charts). [card]

## Weak at
- Fine texture, noise and busy photos: long outputs, painterly, may stop at the length cap. [card]
- Transparent parts: they become white (the card flattens alpha onto white). [card]
- A stray stroke now and then on photos with greedy decoding; Loose was the cleanest there. [pack]

## Settings
- detail: `exact` (default; temperature 0, the same drawing every time) for logos, text, diagrams, charts; `loose`
  (temperature 0.6) for photos and painted art, fewer loops. [card]
- max_tokens: 2000–30000, default 30000 (the card's cap). A logo needs a few hundred, a simple photo about 3000.

## Speed and memory
- About 50 tokens a second on MPS in bf16 after a 2 s read of the picture: a logo in 5 s, a simple photo in about
  1 min, the full cap in about 10 min (the run stops drawing at 12). [pack]
- About 15 GB while it runs (the 2048² picture read sets it, whatever the image); nothing stays loaded after. [pack]
- The first run after a restart reads 6.7 GB of weights. [pack]

## Pitfalls
- "Incomplete SVG": the drawing hit the length cap. Try Loose, or crop the image to the part you need.
- The SVG is drawn on the take's own size; its PNG poster is what other models and the Timeline read.
- Not for video takes. Text-to-SVG and SVG uploads are not offered.

## Recipes
- `to-svg-logo`: Exact, for logos, icons, title art, text and diagrams.
- `to-svg-art`: Loose, for photos and painted art.
- Then `make_code_shot` with the SVG take as an input (the Vector style: Draw, Assemble, Morph, Pop).

## Sources
- [card] The model card's Inference section (no prompt guide exists: the prompt is always `<image> SVG:`):
  https://huggingface.co/baidu/Unlimited-SVG (kept as guide/model-card.md), and the repo
  https://github.com/baidu/Unlimited-SVG.
- [pack] Plan 65 phase 0 (2026-12-08, docs/plan/65-image-to-svg.md "Phase 0 results"): MPS, bf16 and fp32, a logo
  and a photo-like scene.
