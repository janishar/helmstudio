// Create's kind tabs (RedesignCreate S1): a .seg on the header line, each tab its kind's orb (name as tooltip), the
// others dimmed; the focus ring stays the outline outside.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8").replace(
  /\s+/g,
  " ",
);
const rule = (sel: string) =>
  css.match(new RegExp(`${sel.replace(/[[\]().:"]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";

describe("the kind tabs' CSS", () => {
  it("a 22 px orb per kind; the picked one at full strength; the focus ring outside", () => {
    expect(rule(".ks .ki")).toMatch(/width: 22px/);
    expect(css).toMatch(
      /\.ks button\[aria-selected="true"\] \.ki, \.ks button:is\(:hover, :focus-visible\) \.ki \{ opacity: 1;/,
    );
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--a1\); outline-offset: 2px;/);
  });
});
