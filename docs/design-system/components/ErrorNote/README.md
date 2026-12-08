# ErrorNote

An error message with an optional Retry (kit.tsx `ErrorNote`): a "!" glyph (`bad` disc, `g` text), then `bad` text, 13px, on `s2`, 12px corners, 8px 8px 8px 12px padding, `role="alert"`.

- The text is the server's own `detail` (every API error is `{"detail": string}`), shown as is: a plain sentence saying what went wrong, and what to do when there is something. Short where it can be: "Studio offline", "Couldn't load".
- Retry is a key at key size (`h-key px-[18px]`, alpha.12 row 23), at the end.
- In a card grid it sits above the skeleton; in a side panel under its title (RedesignDialogs 4.5).
- While the StatusBanner shows, a note whose text is the outage's own is held back: one message, not five.

The consumer provides the message and, if it can be retried, `onRetry`.

## Redesign (plan 62)

The "!" glyph and the shorter lines are new (RedesignDialogs 4.5, AssistantGlobal G13).
