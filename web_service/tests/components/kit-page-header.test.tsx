// @vitest-environment jsdom
// A page's name never shrinks to nothing on a crowded header line (the Gallery at 1280 px, alpha.18 row 13).
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { PageHeader } from "@/components/kit";

afterEach(cleanup);

it("keeps a page name's width; a built title may truncate", () => {
  render(<PageHeader title="Gallery" />);
  expect(screen.getByRole("heading", { name: "Gallery" }).className).toMatch(/\bshrink-0\b/);
  cleanup();
  render(<PageHeader title={<span>A long take name</span>} />);
  const h = screen.getByRole("heading", { name: "A long take name" });
  expect(h.className).toMatch(/\bmin-w-0\b/);
  expect(h.className).not.toMatch(/\bshrink-0\b/);
});
