# Plan 73 · MiniMax H3 and H3 Image: Base downloads from the official repos

[← Plan index](../README.md)

Owner, 2026-12-10: "minimax h3 has official source its not in our app" (Models page: Base of MiniMax H3 and MiniMax H3
Image shows "no download source"), approved the design below, then "yes add it now dont download the weights to
verify". alpha.15 row 15.

**Status:** Built, 2026-12-10, on `feat/h3-base-source`. Not merged. No weights downloaded: HF API listings and
metadata only; tests use the fake hub and tmp folders.

## 1. What changes

- **Base of both packs gets a `source`** (official repos, pinned commits, exact byte counts from the HF API).
- **model.yaml `links`** (per variant, `{path: relative target}`): the downloader makes them as relative symlinks
  once the files land, and does not fetch the source's files under them.
- **model.yaml `stored`** (per variant, `{component: dtype}`): the models key's `stored` while the files are off disk,
  so Base reads `bf16 · int8 at load`, not `int8 · stored quantized`.

| Variant | Repo @ revision | Fetches | Links | Bytes |
|---|---|---|---|---|
| H3 Base (`MiniMax-H3`) | MiniMaxAI/MiniMax-H3 @ 1cc7549f (the head, 12253298, has the same files) | LICENSE, README.md, model_index.json, FL2VA/model_index.json, FL2VA/transformer/*, Ref2VA/* (100 files) | FL2VA/{text_encoder, video_vae, audio_vae, tokenizer, processor} → ../Ref2VA/… | 210,331,767,224 |
| H3 Image Base (`MiniMax-H3-Image`) | MiniMaxAI/MiniMax-H3-Image @ 8ced6006 | LICENSE, README.md, model_index.json, modular_model_index.json, processor, scheduler, tokenizer, text_encoder, transformer_diffusers, vae_diffusers (55 files) | text_encoder → ../MiniMax-H3/Ref2VA/text_encoder | 135,376,017,407 (68,649,506,878 when linked) |

The linked parts are the same files by the HF API's hashes: FL2VA's text encoder, VAEs, tokenizer and processor equal
Ref2VA's; H3 Image's text_encoder equals H3's Ref2VA/text_encoder. FL2VA and Ref2VA transformers differ (both fetched).

## 2. Rules (runner_service/core/download.py `linking`)

- **Link made, or one already there kept,** when its target is fetched by the same plan (H3's own Ref2VA) or is
  already a complete folder (files, no unfinished-download marker) inside the same models folder, resolved: a target
  reached through a link to another disk does not count (H3 on the T9 behind a link: H3 Image fetches its own text
  encoder).
- **Else fetched**: the files under the path come from the variant's source. A link at the path (dangling, or to an
  unfinished target) is removed first (the link only, never its target), so nothing is written through a link.
- **A real folder at the path** is the variant's own copy, never replaced by a link or deleted: fetched into when the
  source has files under the path (H3 Image's text_encoder); else (H3's FL2VA parts) it must hold the target's files
  at their sizes (the planned files, or the target on disk), or the job fails (`internal`, "… is a folder unlike …:
  remove it") and the user removes it.
- **Refused** (`internal`): a target outside the models folder, a link path under a symlinked folder.
- **Presence** reads through links (component globs follow them; unchanged). Manifests and bytes list only real
  files (unchanged). **Delete** removes a link, never its target; a target another model links to stays when its own
  model is deleted (unchanged, `linked_from_outside`).

## 3. Decisions (made alone, owner not asked)

1. H3 pinned at 1cc7549f, base-fp8's revision, not the head: the HF API shows no file changed between them.
2. H3 Image Base's `bytes` is the full download (its own text encoder); the link saves 68.6 GB when H3 is there.
3. No contract version bump: no field added; `stored`'s description now says the off-disk value comes from model.yaml
   (registry.schema.json, contracts/README.md), and the download section describes `links`.
4. `stored` declared only for the bf16 weights (transformers, text encoder); VAEs left out (not checked).
5. base-int8 variants unchanged (no source yet). When their repos are published, each gets `source` and the same
   `links` (H3: FL2VA → ../Ref2VA; H3 Image: text_encoder → ../MiniMax-H3-int8/Ref2VA/text_encoder).
6. Web unchanged: with `stored: bf16` it already shows `bf16 · int8 at load`.

## 4. Left open

- A real download of either Base was not run (owner: no weights). First real download is the check.
- A hand-made Base folder has no sidecars: a download over it re-hashes every file (slow, once).
