# Accessibility

We want helmstudio to be usable with a keyboard, a screen reader and reduced motion. It is alpha software and not there
yet. This page says what works and what does not.

## What works today

- Keyboard shortcuts in the Timeline (Space, J K L, arrows, I O X, M and more); press `?` for the full sheet.
- Dialogs trap focus, close with Esc and return focus.
- Controls have `aria-label`s in most of the app.
- A visible focus ring on every focusable element.
- Reduced motion: animation is cut to near zero, and the style picker shows stills instead of loops.
- Light and dark colours follow the [design system](docs/design-system/).

## Supported environments

Chrome or Chromium 135 and newer, and the Mac app.

## Known limitations

- The Timeline, Magic board canvas and video editing are mouse-heavy; not every action has a keyboard path.
- Screen reader support is partial. Media, the canvas and the timeline are not fully described.
- Other browsers are not tested.

## Report a barrier

Open a [GitHub issue](https://github.com/janishar/helmstudio/issues/new/choose) with the label `accessibility`. Say the
screen, what you use (browser, assistive tech) and what blocked you.

More at [helmstudio.in](https://helmstudio.in).
