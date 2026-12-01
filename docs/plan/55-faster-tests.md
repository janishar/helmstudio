# 55 · Faster tests

Owner, 2026-12-01: "the full test suite is running now (about 25 min) how we can reduce it for future", then "yes plan
it after the dialog". Build after plan 53. Status: **built** 2026-12-01 (alpha.10 row 41): 23 → 18 min, not the 8 min
target; why and the ways on are under Built. Replaces the backlog's "Faster test loop"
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

## Built (2026-12-01)

- **Measured** (serial, `--durations=40`): 22:53 for `make test` (21:58 in pytest; 883 passed, 1 failed, 116 skipped).
  A no-change image rebuild is 3 s: Docker's build cache already rebuilds only what changed (step 3 needed nothing).
  The fixed sleeps are few and small; the long tests wait on the stack's own timers (a host's 30 s offline and lease,
  the 1 min idle unload, Kong's 60 s key cache).
- **Parallel:** `make test` runs 4 pytest-xdist workers (whole files each; each worker has its own users A and B),
  then the `serial` tests alone (`SERIAL` in contract_tests/tests/conftest.py: the fake OpenAI server's scripts and
  request log, model sources and admin settings, the fake host's models, pins, idle unloads and second host, the
  queue, a stopped runner, the thumbs queue). `J=1` runs everything in one process. Each process signs in as its own
  client IP (the test stack's Kong trusts X-Forwarded-For), so workers and runs in a row never share the 20/min,
  200/h sign-in limit.
- **Flaky fixes:** the web's assistant tools now update in layout effects (assistant-timeline, assistant-libraries);
  studio's ~/.helm/plugins watch looks again once a dropped folder settles (test_skills, a real miss: a tick within
  2 s of the drop never found it); test_steer waits for the fake server's call, not 1.5 s. test_director_chat never
  timed out in the 7 full runs here (serial and parallel); its cause is not found.
- **Result:** 18 min (parallel part 7.5 min, serial part 9.7 min), same counts as serial (884 passed, 116 skipped).

**Why not 8 min.** The stack has one fake host and a host runs one run at a time: the suite's ~510 runs keep it busy
~7.6 min, so the parallel part cannot go below that whatever J is (4 and 6 both took 7.5 min; more workers only
starve batch tests). The serial part is ~6 min of host timers (test_hosts 4 min: runner kills wait for the 30 s lease
and offline; test_hosts_admin 2.5 min: the 1 min idle unload). Ways on, each the owner's call:

1. A second test stack (about 1.6 GB more) running the serial part beside the parallel one: about 10 min.
2. Two or three fake hosts during the parallel part: the 25 checks of `host == "fake"` outside the hosts tests would
   accept any fake host.
3. Test-only shorter host timers (offline, lease, idle unload): contract numbers today.
4. A faster dispatcher tick (500 ms) and outbox relay (250 ms): about 0.4 s of each run's ~0.9 s on the host.
