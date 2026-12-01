# 55 · Faster tests

Owner, 2026-12-01: "the full test suite is running now (about 25 min) how we can reduce it for future", then "yes plan
it after the dialog". Build after plan 53. Status: **planned**, not built. Replaces the backlog's "Faster test loop"
suite part; that backlog item's live-reload part stays there.

## Today

The contract suite runs about 880 tests in 83 files, one at a time, against the helmstudio-test stack (Kong 8390,
Postgres 5464, fake mode): about 20–25 min a full run, plus the image rebuilds before it.

## Steps (in order)

1. **Measure:** run once with `--durations=30` and save the list. Find fixed sleeps, long polls and slow fake runs, and
   shorten them where the test still proves the same thing (wait on the event, not a timer). Expect 20–30% saved.
2. **Run in parallel:** pytest-xdist with 4–6 workers (`make test` default; `J=1` for one at a time). Each worker gets
   its own users and data; tests that need the whole stack to themselves (a stack restart, global settings, the
   queue's order) get a `serial` mark and run after the parallel part. Target: a full run in 5–7 min.
3. **No needless rebuilds:** `make test` rebuilds a test image only when its service's files changed (content hash),
   instead of every run.
4. **Flaky tests:** fix the director chat timeout (test_director.py) and the two web Assistant tests that fail only
   under a full run (assistant-timeline, assistant-libraries).
5. **The gate rule:** CLAUDE.md's gates name the new time and `J=1`; nothing else changes (full suite once per built
   plan, before a push of untested small changes).

## Done when

Two full runs in a row pass with the parallel default, each under 8 min, with the same counts as a serial run.
Tests never touch the dev stack (Kong 8300, Postgres 5463).
