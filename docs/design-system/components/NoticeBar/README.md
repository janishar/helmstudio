# NoticeBar

One bar above the Assistant's box for a limit that stops it (plan 62, RedesignAssistantGlobal G6, alpha.12 row 10; `.ast .bar2.limit` in the drawer).

- 12/17, radius 16 with a 6 bottom-left, 10px 12px padding; `bad` text on `bad` at 10% with a 1px `bad` ring.
- Words: "Claude limit reached · resets 4:30" (AssistantError `provider_limit` with `resets_at`), "Daily limit · back at midnight". The composer is off with "Back at 4:30" until it lifts.
- A plain notice (`.bar2`, no `limit`) is `t1b` on `s3`.
- Never retried, never a toast.

The consumer provides the reset time.
