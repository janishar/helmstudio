// @vitest-environment jsdom
// The Gallery's new takes join on top by themselves (owner, 2026-11-30: "on new item the gallery did not update"): the
// first page is read again every 5 s while the tab shows; tiles already there stay, an older order is left alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { S } from "@/lib/api";
import { answer, take } from "./helpers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/gallery",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { Gallery } = await import("@/components/gallery/gallery");

const page = (...takes: S<"Take">[]): S<"TakePage"> => ({ takes, next_cursor: null });
const old = take({ id: "aaaaaaaa-0000-4000-8000-000000000001", title: "Old fox" });
const made = take({ id: "aaaaaaaa-0000-4000-8000-000000000002", title: "New fox" });

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const titles = () => screen.getAllByRole("listitem").map((li) => li.textContent);

describe("Gallery live", () => {
  it("a take made elsewhere joins on top within 5 s, without a reload", async () => {
    vi.useFakeTimers();
    let list = page(old);
    answer("GET", {
      "/v1/studio/takes": () => ({ data: list }),
      "/v1/studio/takes/{take_id}": () => ({ data: old }),
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    });
    render(<Gallery initial={page(old)} />);
    expect(titles().some((t) => t?.includes("New fox"))).toBe(false);
    list = page(made, old);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    const now = titles();
    expect(now.findIndex((t) => t?.includes("New fox"))).toBe(0);
    expect(now.filter((t) => t?.includes("Old fox"))).toHaveLength(1);
  });
});
