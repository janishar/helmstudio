# Code shots: gotchas (plan 59)

- **Moving the pin.** Playwright for Python, web's `@playwright/test` and the headless shell move together
  (docs/plan/14-dependencies.md). After a move: `make -C runner_service code-render test-code`; the goldens and the
  page escape tests must pass before the pin lands.
- **WebRTC.** The headless shell honours only `--force-webrtc-ip-handling-policy`; Chrome for Testing only the plain
  `--webrtc-ip-handling-policy`. Both are passed, and the init script deletes `RTCPeerConnection`. The escape test
  takes each lock away in turn: keep it that way.
- **Determinism.** Each chunk is its own x264 stream: the same layout gives the same bytes, another layout the same
  frames within the tolerance (MAD < 1.0), never the same hashes. The same bytes need sliced threads: frame threads
  under the bit-rate cap code the same frames differently from run to run. 2D canvas may move 1 of 255 on a few pixels on a
  cold page.
- **Page globals.** A global named like a browser interface (`window.GPU`) breaks `page.evaluate`; pages keep theirs
  in `window.helm`.
- **Chromium's sandbox.** Playwright passes `--no-sandbox` unless `chromium_sandbox=True`; the pack passes it.
  `sandbox-exec` cannot wrap it (phase 0).
- **The browser's home.** `PLAYWRIGHT_BROWSERS_PATH` (default `<runner cache>/playwright`); the first render fetches
  the shell when it is missing.
