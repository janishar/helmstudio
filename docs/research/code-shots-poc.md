# Code shots: phase 0 spike (2026-12-06)

[← Plan 59](../plan/59-code-shots.md)

Measured on the owner's Mac (Apple M5 Pro, 20 cores, 64 GB, OrbStack) on the night of 2026-12-06, with the dev stack
and the native runners up but idle. Spike code: [code-shots-spike/](code-shots-spike/) (not repo code; raw numbers in
`results.jsonl`). Test pages are ours: `page2d.html` (a Cutline-like card: bars, 400 dots, big type, a credit roll, a
fibre texture) and `page3d.html` (a Tabletop-like town in three.js 0.187.0: ~550 meshes, a 4096 shadow map, fog), both
with a pure `render(t)`.

## What was run

- **Browser**: Playwright for Python 1.64.1 driving Chromium build 1248. Mainly Playwright's
  `chromium-headless-shell` 1248 (156.0.8078.4, fetched into a scratch folder: the Mac's
  `~/Library/Caches/ms-playwright` is gone, see Gotchas); the first matrix used Chrome for Testing 1248 (new headless).
  Flags: `--use-angle=metal`, the egress flags below.
- **Per worker**: one browser, one page at scale 1, `render(t)` by `page.evaluate`, a JPEG (q 90) screenshot piped
  into one ffmpeg per chunk: libx264 `veryfast`, CRF 16, yuv420p, BT.709 tags, closed GOP of 2 s, `-threads 2`.
- **Chunks** go to a queue that the workers drain; the chunks are joined by `ffmpeg -f concat -c copy`.
- **fps** below is steady state (frames ÷ time after the workers were ready); start-up is 0.3–1 s per run.
- **Memory** is the RSS sum of the whole process tree (shared pages counted per process, so it reads high).

## Numbers (headless shell, Metal, with encoding)

| Page | Size | Workers | fps | ms render / capture per frame | Peak GB (browsers / encoders) |
|---|---|---|---|---|---|
| 2D | 1080p24 | 6 | 144 | 3.4 / 35 | 3.8 (2.1 / 1.3) |
| 2D | 1080p24 | 8 | 188 | 3.9 / 36 | 4.9 (2.7 / 1.8) |
| 2D | 1080p24 | 10 | 216 | 6.3 / 37 | 6.0 (3.4 / 2.2) |
| 3D | 1080p24 | 4 | 111 | 3.3 / 31 | 2.9 (1.6 / 0.9) |
| 3D | 1080p24 | 6 | 155 | 3.5 / 33 | 4.2 (2.3 / 1.4) |
| 3D | 1080p24 | 8 | 189 | 4.8 / 35 | 5.5 (3.1 / 1.8) |
| 2D | 4K60 | 6 | 85 | 7.3 / 58 | 7.4 (2.3 / 4.5) |
| 2D | 4K60 | 8 | 100 | 10.6 / 64 | 9.6 (3.1 / 6.0) |
| 2D | 4K60 | 12 | 107 | 27 / 78 | 14.0 (4.5 / 9.0) |
| 3D (1.5×) | 4K60 | 4 | 72 | 4.2 / 49 | 5.4 (1.8 / 3.1) |
| 3D (1.5×) | 4K60 | 6 | 89 | 7.4 / 55 | 8.0 (2.7 / 4.7) |
| 3D (1.5×) | 4K60 | 8 | 89 | 15 / 68 | 10.3 (3.5 / 6.1) |

- **The capture is the cost**, not drawing or encoding: a screenshot takes ~35 ms at 1080p and 50–80 ms at 4K per
  worker; these pages draw in 1–10 ms. One x264 encoder (`veryfast`, 2 threads) does ~108 fps at 4K on its own, so
  encoding takes ~4 % at 4K with `-threads 2` (15 % with x264's own thread count, which also used 3× the memory).
- **Ceilings**: ~200 fps at 1080p and ~100 fps at 4K, whatever the worker count (the CPU: screenshots, JPEG, x264).
- **One worker**: 2D ~29 fps at 1080p, ~20 fps at 4K; 3D ~25 fps at 1080p, ~19 fps at 4K.
- **Chrome for Testing vs headless shell**: the same fps up to 6 workers, but ~1 GB per browser against ~0.35 GB, and
  the shell scales further (2D 4K at 8 workers: 82 fps against 100). The runner uses the shell.

## 20-minute shots (these light pages)

| Shot | Frames | Workers | Render |
|---|---|---|---|
| 2D 1080p24 | 28,800 | 8 | ~2.6 min |
| 3D 1080p24 | 28,800 | 6 | ~3.1 min |
| 2D 4K60 | 72,000 | 8 | ~12 min |
| 3D 4K60 | 72,000 | 6 | ~13.5 min |

The plan guessed 25 min (1080p24) and 1.5–2 h (4K60). Real style pages draw more per frame; that time adds to the
capture per worker (formula below), so a heavy 4K60 style lands nearer 30–45 min.

## Variants tried

| Variant (2D 4K60, 6 workers, 10 s) | fps | Encoders' peak | File |
|---|---|---|---|
| No encoding (capture only) | 86 | — | — |
| x264 `veryfast`, own threads | 72 | 14.3 GB | 25.4 MB |
| x264 `veryfast`, `-threads 2` (20 s run) | 82 | 4.5 GB | 41.6 MB / 20 s |
| x264 `medium`, own threads | 59 | 19.0 GB | 27.3 MB |
| VideoToolbox H.264, `-q:v 75` | 62 | 2.0 GB | 61.0 MB |
| Canvas `toDataURL` instead of a screenshot | 79 | 14.3 GB | 25.4 MB |

- **PNG screenshots**: 4× slower than JPEG (135 ms a frame at 1080p). Not used.
- **Canvas `toDataURL('image/jpeg')`**: the same bytes as the screenshot for a one-canvas page, +20 % fps at 1080p,
  +10 % at 4K, but it misses anything drawn outside the canvas (DOM text, SVG). Not used now (backlog idea: a
  manifest `capture: canvas` for pages that are one canvas).
- **3D supersample at 4K**: 2× (7680 × 4320) works on Metal (max render buffer 16384) and costs ~10 % against 1.5×.
  SwiftShader's limit is 8192.
- **File sizes** (CRF 16, `veryfast`): 1080p24 ≈ 47–50 MB a minute; 4K60 ≈ 100 MB (2D) to 120 MB (3D) a minute, so a
  20 min 4K60 take is 2–2.5 GB.

## Chunks, join and determinism

- **30 s chunks joined by stream copy**: 1080p24 60 s (2 chunks) → 1,440 frames; 4K60 60 s (2 chunks) → 3,600
  frames; `ffmpeg -f null` decodes both with no error; the join takes 0.1–0.2 s.
- **Encoding is deterministic**: the same captured frames give byte-identical chunk files (x264, 2 threads).
- **3D on Metal**: every run gave the same frame hashes, at every worker count and chunk layout.
- **2D canvas is not byte-stable**: a frame drawn by a fresh page (the first frames of a chunk) can differ from the
  same frame drawn after warm-up by 1 of 255 on 2–3 pixels (anti-aliasing of arcs). So chunked and unchunked renders
  match within the golden tolerance (MAD < 1.0), not by hash; a chunk's own file hash is still exact for Retry.
- **Short shots**: one 30 s chunk would use one worker, so the chunk length is `clamp(length ÷ workers, 2 s, 30 s)`.

## Stills in the VM (slim Linux container under OrbStack, SwiftShader)

`python:3.14.10-slim-trixie` + Playwright 1.64.1 + `chromium-headless-shell` 1248 (`playwright install --with-deps
--only-shell`) + Debian ffmpeg and bubblewrap: a 1.57 GB image (arm64). Run as a job user, `--network none`,
read-only root, 4 CPUs, 8 GB:

| Still | ms each | Peak GB |
|---|---|---|
| 2D 1080p | ~115 | 0.7 |
| 3D 1080p (1×) | ~160 | 1.0 |
| 3D 1080p (2×) | ~350 | 1.3 |
| 2D 4K | ~250 | 1.0 |
| 3D 4K (1×) | ~390 | 1.4 |

Browser start ~0.25 s. Six stills of a 3D page take ~2.5 s, well under the 60 s `stills` cap. The picture matches
Metal's (shadows, fog). Renderer: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device ...))".

## Sandbox in the container

- **OrbStack's default seccomp refuses user namespaces**: `bwrap` fails ("No permissions to create a new
  namespace"), `unshare -U` gets EPERM, and Chromium's own sandbox fails ("Chromium sandboxing failed!").
  `/proc/sys/user/max_user_namespaces` is 32127: the kernel allows them, the seccomp filter does not.
- With `seccomp=unconfined`, bwrap works (no caps, no network, no secrets visible) but `--proc /proc` also needs
  `systempaths=unconfined`; without its own `/proc` it works. Chromium's sandbox works too.
- **The `code-exec` shape, tested by hand** (default seccomp, `--network none`, all caps dropped but SETUID, SETGID,
  CHOWN, FOWNER and KILL for the agent; scripts dropped to a job user by `setpriv --no-new-privs --inh-caps=-all`):
  no network ("Network is unreachable"), no DNS, no `/run/secrets`, job1 cannot read job0's 0700 folder, no
  capabilities, `RLIMIT_NPROC` 64 stops a fork loop at 63 while job0 still runs, `kill -9 -1` as the slot's user
  leaves none of its processes, `ptrace` of PID 1 refused.
- **Pages in the container**: with no locks, the page reaches the container's own loopback (fetch, worker, iframes,
  WebSocket) but not the internet; with the route rules and flags nothing reaches anything. So nothing may listen on
  code-exec's loopback.

## Escape tries on the Mac (`escape.html`, by hand)

The page tries: fetch to 127.0.0.1, localhost, a public site and a public IP; `file://`; `<img>`; CSS `@import`;
`FontFace`; `sendBeacon`; WebSocket; EventSource; `<link rel=prefetch>`; `<audio>`; `window.open`; a fetch from a Web
Worker, an `srcdoc` iframe and a `data:` iframe; a service worker; WebRTC STUN to a local UDP port, to a public name, to
a public IP, and through a fresh iframe's `RTCPeerConnection`. A local HTTP and UDP listener counts what arrives.

| Locks | Local hits | Internet |
|---|---|---|
| None | all HTTP tries and UDP | fetch, STUN (srflx candidates) |
| Request blocking only (route fulfil, all else aborted) | UDP (STUN) | STUN to a name and to an IP |
| Flags only, with `--force-webrtc-ip-handling-policy` (the plan's) and no RTC script | UDP | STUN to a public IP |
| Flags only, `--webrtc-ip-handling-policy=disable_non_proxied_udp`, no RTC script | none | none (no ICE candidates) |
| Flags + RTC script | none | none |
| **Route + flags + RTC script, Chromium's sandbox on (the pick)** | **none** | **none** |
| `sandbox-exec` profile alone (Chromium's sandbox off) | none | none |
| `sandbox-exec` with Chromium's sandbox on | — | the renderer crashes |

- **`sandbox-exec` cannot wrap Chromium with its own sandbox on**: the renderer crashes even under an allow-all
  profile (macOS seatbelt does not nest). Choosing between them, Chromium's sandbox stays (it is what stops a
  compromised renderer); `sandbox-exec` is dropped.
- **Two locks per path without it**: HTTP and its kin are blocked by the route rules and, independently, by the dead
  proxy plus `--host-resolver-rules`; WebRTC by `--webrtc-ip-handling-policy=disable_non_proxied_udp` and,
  independently, by deleting `RTCPeerConnection` in an init script (which also runs in iframes).
- **Playwright starts Chromium with `--no-sandbox` unless asked**: the runner must pass `chromium_sandbox=True`.
- Chromium's sandbox on costs nothing measurable (3D 4K60, 4 workers: 68 fps either way) and Metal works under it.

## Decisions (mine, 2026-12-06 night; the owner may overturn any)

1. **Render binary**: Playwright's `chromium-headless-shell` 1248 (156.0.8078.4) with `--use-angle=metal`. Metal
   works in the shell; it uses a third of new headless's memory.
2. **Workers on the owner's Mac**: 8 for 2D, 6 for 3D (was 6 and 2). More gives ≤ 7 %.
3. **Encoder**: libx264 `veryfast`, CRF 16, `-threads 2` per chunk encoder. Not `medium` (−20 % fps for −7 % size),
   not VideoToolbox (no CRF, 2.4× the size at the tried quality, determinism unknown).
4. **Capture**: JPEG q 90 screenshots of the page. Canvas capture to the backlog.
5. **Chunk length**: `clamp(length ÷ workers, 2 s, 30 s)`. **Chunk time cap**: 60 s + 4 × the planned chunk time,
   at least 60 s + 0.25 s a frame.
6. **Memory plan** (`peak_gb`, RSS, conservative): 2D `0.5 + workers × (0.3 + 0.14 × mp)`, 3D `0.5 + workers ×
   (0.4 + 0.15 × mp)`, `mp` = megapixels of the shot (1080p 2.07, 4K 8.29). 4K60 2D at 8 workers: 12.2 GB plan
   against 9.6 measured.
7. **Time plan**: `render_s = frames ÷ min(workers × 1000 ÷ (25 + 5 × mp + style_ms), 300 ÷ √mp) + 1 s`, where
   `style_ms` is the style's measured draw time per frame at that size (the manifest's guess until measured).
8. **3D supersample**: 2× up to 1440p, 1.5× at 4K (as planned).
9. **Mac egress locks**: Chromium's sandbox on (`chromium_sandbox=True`), route fulfil on `https://bundle.helm/` with
   all else aborted, service workers blocked, `--proxy-server=127.0.0.1:9 --proxy-bypass-list=<-loopback>`,
   `--host-resolver-rules=MAP * ~NOTFOUND`, `--webrtc-ip-handling-policy=disable_non_proxied_udp`, the RTC init
   script. No `sandbox-exec`.
10. **VM sandbox: the sibling `code-exec` container** (the plan's fallback), not bubblewrap: OrbStack's default
    seccomp refuses user namespaces, and relaxing seccomp on the container that holds the secrets and the network
    would add the kernel's user-namespace surface right there (Docker on Ubuntu 24.04+ may refuse them as well, via
    AppArmor; not tested). code-exec has `network_mode: none`, no secrets, the default seccomp, a read-only root, and
    shares only the work volume; scripts and the stills browser run there as the slot's job user (`setpriv
    --no-new-privs`, no caps, rlimits), cleaned up with `kill -9 -1` as that user; Chromium there runs with
    Playwright's `--no-sandbox` (no user namespaces) behind the route rules and flags; nothing listens on its
    loopback. bubblewrap leaves the tool set.

## Gotchas

- `~/Library/Caches/ms-playwright` is missing on the Mac, so web's `make e2e` (which assumes the cached build 1248)
  would download it. A Chrome for Testing 1248 build from another tool on the Mac (used for the first matrix) is version
  156.0.8078.80, not Playwright's 156.0.8078.4.
- A page global named like a browser interface breaks the capture: `window.GPU` (WebGPU's interface) made
  `page.evaluate` fail with "Illegal constructor". The page contract keeps its own names (`DUR`, `render`, `READY`,
  `EV`, `TEXTS`); the style guides say to keep other globals in one `helm` object.
- Debian trixie's ffmpeg moved to `7:7.1.6-0+deb13u1`.
- **Phase 1 correction** (2026-12-06 night, plan 59 calls): the escape runs above used Chrome for Testing. In the
  headless shell `--webrtc-ip-handling-policy` does nothing and `--force-webrtc-ip-handling-policy` is the one that
  stops a STUN, so the runner passes both. And the "same hashes at every layout" were the captured frames: decoded,
  each chunk is its own x264 stream, so two layouts match within the tolerance, not by hash.

## How to run

```sh
uv venv -p 3.14 .venv && uv pip install -p .venv/bin/python playwright==1.64.1 psutil
PLAYWRIGHT_BROWSERS_PATH=$PWD/pw .venv/bin/python -m playwright install chromium-headless-shell
export CHROME=$PWD/pw/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell
export THREE_DIR=<three@0.187.0>/build S=<repo>/docs/research/code-shots-spike
.venv/bin/python $S/render.py --page page3d.html --size 3840x2160 --fps 60 --dur 30 --workers 6 --chunk-s 5 --ss 1.5 --threads 2
.venv/bin/python $S/escape.py route_flags        # modes: raw route flags sbx all route_flags flags_no_rtc_script
docker build -t helmstudio-spike/code-shots:phase0 $S   # then bwrap-check.sh and exec-check.sh inside it
```
