# helmstudio plan — Dependencies

[← Plan index](../README.md)

## 18. Dependencies and keeping them current

The project starts on the latest stable release of everything, checked against
the package registries on 2026-11-14. The reference repository is a patch or a
minor behind on several of these; helmstudio does not copy its lockfiles.
This section owns version numbers; other sections name libraries without them.

### 18.1 Pins

**Go** (`go.mod` holds minimums, `go.sum` locks)

| Item | Version |
|---|---|
| Go toolchain | 1.27.4 (`go 1.27`, `toolchain go1.27.4`; image `golang:1.27.4-alpine3.24`) |
| gin | v1.12.0 |
| pgx/v5 | v5.13.0 |
| goose/v3 | v3.30.1 |
| nats.go | v1.55.0 |
| nats-server/v2 (tests) | v2.15.3 |
| aws-sdk-go-v2 | core v1.48.0, s3 v1.114.10, config v1.33.18, credentials v1.21.0 (bump together) |
| golang.org/x/crypto | v0.59.0 |
| golang.org/x/image | v0.47.0 (studio: webp header check of uploads) |
| golang-jwt/jwt/v5 | v5.3.1 |
| modelcontextprotocol/go-sdk | v1.8.0 (cli only: `helm mcp`, plan 16; 2026-09-04, the newest stable release; v1.9.0 was a pre-release on 2026-11-22) |

**Infrastructure** (exact image tags, by digest in production)

| Item | Version |
|---|---|
| Kong (open source) | 3.9.4 — the newest open-source line; do not plan on later features. `KONG_NGINX_WORKER_PROCESSES=2` (kong/Dockerfile): the default starts one worker per core the VM shows, 1.2 GB on the Mac. `KONG_PLUGINS` lists only the plugins kong.yml uses (correlation-id, request-size-limiting, rate-limiting) plus apikey-auth-plugin, and `KONG_MEM_CACHE_SIZE=16m` (2026-11-23: idle 177 → 132 MB) |
| Kong go-pdk | v0.11.2 (maintenance mode) |
| PostgreSQL | 18.7, image `postgres:18.7-alpine3.24` (2026-11-23; 426 MB against 698 MB for the Debian one). Clusters use the builtin collation provider (`C.UTF-8`), so a libc change never reorders indexes; the volume is `pgdata18a` (the old glibc dev volume `helmstudio_pgdata` is kept, never reused) |
| NATS server | 2.15.3 |
| SeaweedFS | 4.53: our image `helmstudio/seaweedfs` (deploy/seaweedfs/Dockerfile) copies only the static `weed` binary and `filer.toml` from `chrislusf/seaweedfs:4.53` onto Alpine 3.24.3, user `seaweed` (uid 1000, as upstream), 1.03 GB → 317 MB (2026-11-23). Upstream's other binaries (weed-volume, weed-worker, weed-vector) are never run by `weed server`. Compose passes upstream's entrypoint flags (`-volume.max=0 -master.volumeSizeLimitMB=1024`); without them it idles at ~210 MB |
| nats-box (stream and KV setup) | 0.20.2 |
| Alpine (Go, web and SeaweedFS runtime images) | 3.24.3 |
| Python slim (code_service's images `code` and `code-exec`; plan 59 phase 2) | `python:3.14.10-slim-trixie` (Playwright's Chromium needs glibc: no Alpine) |
| code-exec tool set from Debian trixie (plan 59 phase 2; the AI's scripts) | ffmpeg `7:7.1.6-0+deb13u1` (apt, exact; moved with the base image; checked 2026-12-06). No bubblewrap: phase 0 picked the `code-exec` container |
| Node.js in code-exec (plan 59 phase 2; `/opt/tools/node`, for the AI's scripts) | 26.13.1 LTS, the same as web's (the binary copied from the official `node:26.13.1-trixie-slim` image) |
| Docker Compose | 2.20 or later (current v5.7.1); no `version:` key |

**Python** (`pyproject` floors plus a committed `uv.lock`)

| Item | Version |
|---|---|
| Python | 3.14 (`>=3.14,<3.15`; 3.15 is a month old and unproven across the ML stack; never 3.14.1, which torchvision excludes) |
| uv | 0.13.8 (exact, via `required-version`) |
| ruff | 0.17.5 (exact) |
| pytest, pytest-asyncio | ≥ 9.2.0, ≥ 1.5.0 |
| pydantic | ≥ 2.14.3 |
| nats-py | ≥ 2.16.0 |
| psycopg, psycopg-pool | ≥ 3.3.9, ≥ 3.3.3 |
| langgraph | ≥ 1.2.22, < 1.3 |
| langchain-core | ≥ 1.8.0, < 2 |
| langchain-openai, langchain-anthropic | ≥ 1.8.0, ≥ 1.7.10 (optional extras) |
| langgraph-checkpoint, -postgres | ≥ 4.3.2, < 5; ≥ 3.2.1, < 4 |
| jsonschema | ≥ 4.26.0 |
| boto3 | ≥ 1.44.3 (wrapped in threads; not `aioboto3`, which pins a year-old stack) |
| huggingface_hub | ≥ 2.4.0, < 3 |
| safetensors | ≥ 0.8.0 |
| torch + torchvision | 2.15.* with 0.29.* (an exact pair) |
| diffusers, transformers, accelerate | ≥ 0.43.0; ≥ 5.23.0, < 6; ≥ 1.15.0 |
| einops, torchaudio (torch extra: the ltx pack's vendored ltx-core) | ≥ 0.8.2; 2.11.1 (exact: pure Python, runs on torch 2.15) |
| open-clip-torch, timm (torch extra: the mmaudio pack's DFN5B CLIP; plan 38) | ≥ 4.2.2; ≥ 1.0.31 (as the MMAudio samples ran them; numpy stays ≥ 2, MMAudio's < 2.1 pin is not needed) |
| rotary-embedding-torch (revoice extra: the stems pack's BS-Roformer-SW, our own model code in `packs/stems/child/roformer.py`; plan 64 phase 6) | ≥ 0.9.2 (0.9.2 locked; MIT; needs only torch and einops) |
| ltx-core (env torch, ltx's NVIDIA variants) | vendored 1.6.2 at commit daa6b16 in `runner_service/packs/ltx/vendor/ltx_core/` (Apache-2.0; two helmstudio patches, VENDORED.md) |
| mlx | ≥ 0.32.4 (mlx-lm is not used: the llm pack runs text and images through mlx-vlm) |
| mlx-vlm | ≥ 0.7.12 (Mac-only: the mlx env's extra `llm`, with llguidance for constrained JSON; `make runners` syncs it) |
| numpy, pillow | ≥ 2.5.4, ≥ 13.0.0 |
| pedalboard (runner base, also envs/code and envs/mlx; the Mixer's stretch job, plan 85: `time_stretch` on Rubber Band Library v3, R3 engine, with formant keeping; Spotify's wrapper) | 0.9.26 (exact; GPL-3.0, licence noted, not a filter; cp314 wheels for macOS arm64, Linux aarch64 and x86_64, Windows, about 5 MB each; numpy its only dependency, now in the runner base at ≥ 2.5.4) |
| code_service tool set (plan 59, not built; its own venv in `/opt/tools` for the AI's scripts, apart from the service's; exact) | numpy 2.5.5, pandas 3.1.2, pillow 13.0.0, shapely 2.2.0, scipy 1.18.1, fonttools 4.69.1 |
| playwright (code-exec's agent, `code_service/exec/uv.lock`, plan 59 phase 2; the runner's `code` env `runner_service/envs/code`, built in phase 1 with psutil >= 7.2.2 for its memory watch) | 1.64.1 (exact: the same release as web's `@playwright/test`, so Chromium build 1248 and its `chromium-headless-shell` (156.0.8078.4; Metal works in it, phase 0) serve both; move all three together, after the code goldens pass) |
| h3.c (env native) | vendored at commit 4cafd17 in `runner_service/vendor/h3c/` (MIT; built by `make h3` with the Command Line Tools clang); a new pin means new goldens |
| ZONOS3 ggml server (env native) | vendored at commit 96d9e0e in `runner_service/vendor/zonos3/` (MIT; ggml a05c992 with ZONOS3's 11 patches applied, zyphra-textnorm 170c571 trimmed to the library: no crates); a new pin means new goldens |
| CMake, cargo (build tools of `make zonos3`) | CMake ≥ 3.18 (4.5.0 here), cargo / rustc ≥ 1.88 (1.99.1 here, Homebrew), with the Command Line Tools clang; offline, nothing fetched |

**Web** (exact for framework and compiler, ranges for the rest; lockfile committed)

| Item | Version |
|---|---|
| Node.js | 26.13.1 LTS |
| Next.js (+ eslint-config-next) | 16.4.6 |
| React, React DOM | 19.3.1 |
| TypeScript | 6.0.3 — deliberately not 7 (the native compiler); the type generator and lint plugins have not declared support |
| Tailwind CSS | ^4.3.5 |
| shadcn CLI | 4.23.0 (run with `npx`, not a dependency) |
| lucide-react | ^1.73.0 |
| @xyflow/react, elkjs | ^12.12.1, ^0.12.1 |
| openapi-typescript, openapi-fetch | 7.13.0, 0.17.0 (exact) |
| vitest, Playwright (`@playwright/test`), eslint | ^5.1.0, 1.64.1 (exact: its Chromium build 1248 is the one cached in `~/Library/Caches/ms-playwright`; `make e2e` downloads no browser), ^10.15.0 |
| @testing-library/react, @testing-library/dom, jsdom | 16.3.3, 10.4.2, 30.1.3 (exact; component tests in `tests/components/`) |
| prettier | 3.10.1 (exact) |
| next-themes, server-only | ^0.4.6, ^0.0.1 |
| pdfjs-dist (the Assistant reads an attached PDF's text in the browser, loaded only then; plan 63 phase E, alpha.12 row 4) | ^6.5.438 |
| tone (Tone.js, MIT: the Mixer's live engine, loaded only on the Mixer page in the browser; plan 64 phase 4, alpha.13 row 7) | ^15.1.22 |
| mediabunny (MPL-2.0: video uploads read, converted to H.264 MP4 over WebCodecs and their poster drawn in the browser, loaded only then; no ffmpeg.wasm; alpha.13 row 3, plan 20 24.5) | ^1.66.5 |
| three.js (code shots' 3D styles, shipped as a file in the code workspace and every 3D bundle; `code_service/tools/package-lock.json`) | 0.187.0 (exact; a bundle records its version in its manifest) |
| esbuild (code_service tool set, `/opt/tools`; `code_service/tools/package-lock.json`) | 0.28.2 (exact) |

**Mac app** (`desktop/`, plan 31; exact; downloads checked against each release's sha256 file)

| Item | Version |
|---|---|
| Electron | 45.2.3 (2026-11-04; its own bundle is the app, renamed: no packager) |
| TypeScript, esbuild, @types/node (build only: `make out` bundles `src/*.ts` to `out/`, `make lint` runs `tsc --noEmit`) | 6.0.3 (as web), 0.28.2 (as code_service), 24.19.4 (Electron 45's Node 24) |
| Colima | v0.10.3 (`colima-Darwin-arm64`), profile helmstudio, vz, Docker runtime |
| Lima | 2.3.0 (`lima-2.3.0-Darwin-arm64.tar.gz`); limactl re-signed ad hoc with its upstream entitlements (virtualization, network client and server) |
| uv (shipped in the app) | 0.13.8, as the runner lockfiles require |
| Docker CLI (shipped in the app) | 29.10.0 (`docker-29.10.0.tgz`, download.docker.com static aarch64, with its `.sha256`) |
| Docker Compose (shipped in the app) | v5.7.1 (`docker-compose-darwin-aarch64`), the CLI plugin |

**GitHub Actions** (`.github/workflows/release-images.yml`; major tags, all on Node 24, none on retired Node 20; alpha.13 row 8)

| Action | Version |
|---|---|
| actions/checkout, setup-go, setup-node, upload-artifact | v7 |
| actions/download-artifact | v8 (artifact names stay unique per upload; `merge-multiple` as v4) |
| docker/build-push-action | v7 |
| docker/login-action, docker/setup-buildx-action | v4 |

### 18.2 Things that must move together

- `langchain-core`, `langchain-openai` and `langgraph`: each release line
  requires the others' current floor.
- `torch` with `torchvision`; on Linux, torch 2.15 brings CUDA 13.2 wheels.
- `mlx-vlm` needs `mlx` ≥ 0.32.4 and `transformers` ≥ 5.14.
- The `aws-sdk-go-v2` modules.
- `next` with `eslint-config-next`; `react` with `react-dom`.
- Playwright for Python (code shots) with web's `@playwright/test` (one Chromium build on the Mac).

Each runner env (`mlx`, `torch`) has its own lockfile, so a model that needs an
older torch gets its own env rather than holding the rest back (section 6).

### 18.3 Staying current

- **Lockfiles are the truth** and are committed: `go.sum`, `uv.lock`
  (`uv lock --check` in CI), `package-lock.json` (`npm ci`).
- **Renovate**, weekly, one config for Go modules, uv projects, npm,
  Dockerfiles and compose files. Related packages are grouped into one update
  (the groups in 18.2). Patch updates merge themselves when the contract suite
  is green; minors are reviewed; majors wait on the dashboard.
- **CI checks**: `govulncheck`, `pip-audit`, `npm audit`, and a report of
  what is outdated.
- **Monthly, by hand**: toolchains and servers — Go, Node LTS, the Python
  minor, Postgres, NATS, Kong 3.9.x patches, SeaweedFS.
- A version bump that changes a golden output (section 11.1) is a decision,
  not a routine update.
