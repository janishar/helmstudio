// @vitest-environment jsdom
// Settings › You › Storage (plan 78, docs/mock/Storage.dc.html): a user's takes (ST3); an admin's host (ST1, ST2):
// rows, Models opening to its items, the menus, Clear caches (ST5), Measure on open when the last is old (ST4).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import user from "../../../contracts/fixtures/http/Storage.valid.json";
import admin from "../../../contracts/fixtures/http/Storage.valid.2.json";
import { closeMenu } from "@/components/context-menu";
import { answer } from "./helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  push.mockReset();
});

const { StorageSection } = await import("@/components/storage");
const labels = () => [...document.querySelectorAll(".cm [data-lv] .lb")].map((b) => b.textContent);
const pick = (name: string) =>
  fireEvent.click(
    [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find(
      (b) => b.querySelector(".lb")!.textContent === name,
    )!,
  );
const more = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));

describe("storage", () => {
  it("shows a user their takes by kind, no Measure; a kind opens in Gallery", async () => {
    answer("GET", { "/v1/studio/storage": () => ({ data: user }) });
    render(<StorageSection />);
    const list = await screen.findByRole("list", { name: "Your takes" });
    expect(within(list).getByText("Video")).toBeTruthy();
    expect(within(list).getByText("3,904")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Measure/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Actions for Thumbnails" })).toBeNull();
    more("Video");
    expect(labels()).toEqual(["Open in Gallery"]);
    pick("Open in Gallery");
    expect(push).toHaveBeenCalledWith("/gallery?kind=video");
  });

  it("shows an admin the host: disks, kinds, models opening, menus and Clear caches", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-13T10:02:00Z") });
    answer("GET", { "/v1/studio/storage": () => ({ data: admin }) });
    const post = answer("POST", {
      "/v1/studio/admin/storage/clear-caches": () => ({ status: 202, data: { hosts: ["mac"] } }),
    });
    render(<StorageSection />);
    await screen.findByText("409 GB free of 1 TB");
    expect(screen.getByText("2 min ago")).toBeTruthy();
    expect(screen.getByText("662 GB")).toBeTruthy();
    expect(screen.getByText("370 GB on ALI T9")).toBeTruthy();
    // measured 2 min ago: no measure on open
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Models" }));
    expect(screen.getByText("MiniMax H3 · int8")).toBeTruthy();
    expect(screen.getByText("Not helmstudio’s")).toBeTruthy();
    expect(screen.getByText("4 folders")).toBeTruthy();
    more("LTX-2.5");
    // a browser: no Show in Finder
    expect(labels()).toEqual(["Open in Models"]);
    pick("Open in Models");
    expect(push).toHaveBeenCalledWith("/models?model=ltx-2.5");
    expect(screen.queryByRole("button", { name: "Actions for Database" })).toBeNull();
    more("Caches");
    expect(labels()).toEqual(["Clear…"]);
    pick("Clear…");
    const dialog = screen.getByRole("dialog", { name: "Clear caches?" });
    expect(within(dialog).getByText("0.3 GB")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear 0.4 GB" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/studio/admin/storage/clear-caches", {
        body: { host: "mac" },
      }),
    );
    expect(await screen.findByText("Measuring…")).toBeTruthy();
  });

  it("measures on open when the last count is over an hour old", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-13T12:00:00Z") });
    answer("GET", { "/v1/studio/storage": () => ({ data: admin }) });
    const post = answer("POST", {
      "/v1/studio/admin/storage/measure": () => ({ status: 202, data: { hosts: ["mac"] } }),
    });
    render(<StorageSection />);
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith("/v1/studio/admin/storage/measure", { body: {} }),
    );
  });
});
