// Create's kind tabs (RedesignCreate S1): a .seg on the header line, each tab with its kind's dot, the others' dots
// dimmed; the focus ring stays the outline outside.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8").replace(
  /\s+/g,
  " ",
);
const rule = (sel: string) =>
  css.match(new RegExp(`${sel.replace(/[[\]().:"]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";

describe("the kind tabs' CSS", () => {
  it("a round dot per kind; the others' dots dimmed; the focus ring outside", () => {
    expect(rule(".kdot")).toMatch(/border-radius: 50%/);
    expect(rule('.ks button[aria-selected="false"] .kdot')).toMatch(/opacity: 0\.55/);
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--a1\); outline-offset: 2px;/);
  });
});
