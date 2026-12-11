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
5. base-int8 variants: sources added 2026-12-11 (§5).
6. Web unchanged: with `stored: bf16` it already shows `bf16 · int8 at load`.

## 4. Left open

- A real download of either Base was not run (owner: no weights). First real download is the check.
- A hand-made Base folder has no sidecars: a download over it re-hashes every file (slow, once).

## 5. base-int8 sources (2026-12-11, `feat/int8-download-source`)

Owner, 2026-12-11: "we will push our converted weights on huggingface", "upload them now"; then these repos as the
`base-int8` download source. No weights downloaded: HF API listings only; the test uses the fake hub.

| Variant | Repo @ revision | Fetches | Bytes |
|---|---|---|---|
| H3 int8 (`MiniMax-H3-int8`) | MiniMaxAI/MiniMax-H3 @ 1cc7549f (`source`, licence must_accept) | model_index.json, FL2VA/model_index.json, Ref2VA/{model_index.json, video_vae, audio_vae, tokenizer, processor} (45 files) | 11,044,150,876 |
| | Janishar/MiniMax-H3-int8 @ f260fef0 | LICENSE, NOTICE, README.md, FL2VA/transformer, Ref2VA/{transformer, text_encoder} (56 files) | 129,589,679,942 |
| | total (`source.bytes`) | 101 files; links FL2VA/{text_encoder, video_vae, audio_vae, tokenizer, processor} → ../Ref2VA/… as Base | 140,633,830,818 |
| H3 Image int8 (`MiniMax-H3-Image-int8`) | MiniMaxAI/MiniMax-H3-Image @ 8ced6006 (`source`, licence must_accept) | model_index.json, modular_model_index.json, processor, scheduler, tokenizer, vae_diffusers (16 files) | 2,359,969,062 |
| | Janishar/MiniMax-H3-Image-int8 @ d0e57c54 | LICENSE, NOTICE, README.md, transformer_diffusers (17 files) | 33,277,718,020 |
| | Janishar/MiniMax-H3-int8 @ f260fef0, `dir: MiniMax-H3-int8` | Ref2VA/text_encoder (23 files), into H3 int8's folder | 35,539,342,843 |
| | total (`source.bytes`) | link text_encoder → ../MiniMax-H3-int8/Ref2VA/text_encoder | 71,177,029,925 |

**H3 Image's text encoder.** The downloader has no fallback that fetches a linked folder from another repo under
another path (a source's files land at their repo paths). So the text encoder is a source with `dir:
MiniMax-H3-int8` (API 1.33): it lands where H3 int8 keeps it, files already there at the Hub's hash are kept, and the
link is always made (its target is fetched by the same plan). The folder is the owner's layout in every case; the
link's 35.5 GB is never fetched twice. Our repos' stray `.DS_Store` files are left out by the patterns.

**Layout check** (HF listings vs `find` on `~/GenAI/models`, read only): the same paths and sizes, but for
- H3 int8: the download adds LICENSE, NOTICE and README.md; the local `Ref2VA/.DS_Store` is not fetched. The five
  FL2VA links are the same.
- H3 Image int8: the download adds NOTICE and README.md (README from our repo, not the official one). The local
  `text_encoder` link is absolute (`~/GenAI/models/MiniMax-H3-int8/Ref2VA/text_encoder`), the download's relative.

**Left open**
- H3 Image int8 fetched alone puts only `Ref2VA/text_encoder` in `MiniMax-H3-int8` (H3 int8 shows partial until it
  is downloaded, then fetches the rest). Its job removes that folder's unfinished-download marker at its end, also
  one an H3 int8 download left there.
- `MiniMax-H3-int8` behind a link to another disk: the plan is refused (a write outside the models folder), where
  Base would fetch its own copy. Move it back, or remove the link, then download.
- With H3 int8 present, the H3 Image int8 plan checks its text encoder files against the Hub's hashes (35.5 GB read
  once when the runner's hash store does not hold them yet).
- No real download run (owner: no weights).
