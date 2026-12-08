// @vitest-environment jsdom
// Save as look (components/create/looks.tsx; plan 62 P3, RedesignTakeDialogs G14): the name, its group, Copy as rows
// with switches (LoRAs only when the take used them), the shared footer; saved, it closes with a toast and Open.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { S } from "@/lib/api";
import { answer, take } from "./helpers";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const { SaveAsLook } = await import("@/components/create/looks");

describe("Save as look (G14)", () => {
  it("Copy: Prompt and Picture, no LoRAs row without LoRAs; Save closes with Saved · group", async () => {
    const posts: unknown[] = [];
    answer("POST", {
      "/v1/studio/library": (init) => {
        posts.push(init.body);
        return { data: { id: "l1", kind: "look", name: "Fox" } };
      },
    });
    answer("GET", { "/v1/studio/library": () => ({ data: { items: [] } }) });
    const onClose = vi.fn();
    const t = take({
      title: "Fox at dusk",
      made_with: {
        prompt: "a fox at dusk",
        workflow_id: "w",
        inputs: {},
      } as unknown as S<"MadeWith">,
    });
    const { rerender } = render(<SaveAsLook take={t} onClose={onClose} />);
    expect(screen.getByRole("switch", { name: "Prompt" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.queryByRole("switch", { name: "LoRAs" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Picture" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    rerender(<SaveAsLook take={null} onClose={onClose} />);
    expect(posts[0]).toMatchObject({
      kind: "look",
      group: "lighting",
      images: [{ take_id: t.id }],
      from_take: { take_id: t.id, prompt: true, loras: false },
    });
    expect(screen.getByText("Saved · Lighting")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/");
  });
});
