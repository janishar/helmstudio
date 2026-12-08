// @vitest-environment jsdom
// alpha.12 row 37 (owner, 2026-12-08: "see wherever underline replace with better ui"): a link is a chip, never
// underlined; inside a sentence the .lk look; one that leaves the app opens a new tab with ↗.
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Bot } from "lucide-react";
import { LinkChip } from "@/components/kit";

afterEach(cleanup);

it("is a chip with an icon and ›, or an inline ↗ link that opens a new tab", () => {
  render(
    <>
      <LinkChip href="/settings?tab=plugins" icon={Bot}>
        Plugins
      </LinkChip>
      <LinkChip href="https://example.com/terms" external inline>
        Terms
      </LinkChip>
    </>,
  );
  const chip = screen.getByRole("link", { name: "Plugins" });
  expect(chip.getAttribute("href")).toBe("/settings?tab=plugins");
  expect(chip.className).toContain("chip");
  expect(chip.className).not.toContain("underline");
  expect(chip.querySelectorAll("svg")).toHaveLength(2);
  const terms = screen.getByRole("link", { name: "Terms" });
  expect(terms.className).toContain("lk");
  expect(terms.getAttribute("target")).toBe("_blank");
  expect(terms.getAttribute("rel")).toBe("noreferrer");
});
