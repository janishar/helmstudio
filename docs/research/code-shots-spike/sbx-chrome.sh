#!/bin/sh
# Plan 59 phase 0: Playwright's executable_path wrapper: Chromium under the render.sb profile.
exec /usr/bin/sandbox-exec -f "$(dirname "$0")/render.sb" "$CHROME" "$@"
