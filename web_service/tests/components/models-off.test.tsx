// @vitest-environment jsdom
// Plan 70 (RedesignModelsSystem M18-M20): an off model is listed last, dimmed with its Off tag; the Off n chip, pressed,
// lists only off models; the variant menu and the panel's On switch turn the whole model off (PUT) or on (DELETE).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import models from "../../../contracts/fixtures/http/ModelList.valid.json";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/shell", () => ({
  useUser: () => ({ id: "u1", roles: [] }),
  useAssistantApi: () => null,
}));
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { ModelsScreen } = await import("@/components/models/models");
const list = models as unknown as S<"ModelList">; // ltx-2.5 is off

const rows = () => [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")];
const labels = () => rows().map((b) => b.querySelector(".lb")!.textContent);
const item = (name: string) => rows().find((x) => x.querySelector(".lb")!.textContent === name)!;

function start() {
  const calls: string[] = [];
  answer("GET", { "/v1/studio/models": () => ({ data: list }) });
  const at = (m: string) => (init: { params?: unknown }) => {
    calls.push(`${m} ${(init.params as { path: { model: string } }).path.model}`);
    return { status: 204 };
  };
  answer("PUT", { "/v1/studio/models/{model}/off": at("PUT") });
  answer("DELETE", { "/v1/studio/models/{model}/off": at("DELETE") });
  render(<ModelsScreen tab="models" />);
  return calls;
}

describe("Models: a model off (plan 70)", () => {
  it("lists it last, dimmed with Off; Off 1 pressed lists only it", async () => {
    start();
    await screen.findByRole("region", { name: "LTX-2.5" });
    const regions = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(regions).toEqual(["Qwen Image 2.1", "LTX-2.5"]);
    const ltx = screen.getByRole("region", { name: "LTX-2.5" });
    expect(ltx.className).toContain("model-off");
    expect(within(ltx).getByText("Off").className).toContain("off-tag");
    expect(screen.getByRole("region", { name: "Qwen Image 2.1" }).className).not.toContain(
      "model-off",
    );
    const chip = screen.getByRole("button", { name: "Off 1" });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(chip);
    expect(screen.getByRole("button", { name: "Off 1 ×" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.queryByRole("region", { name: "Qwen Image 2.1" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Off 1 ×" }));
    expect(screen.getByRole("region", { name: "Qwen Image 2.1" })).toBeTruthy();
  });

  it("the variant menu turns a model off or on, for every user (M20)", async () => {
    const calls = start();
    await screen.findByRole("region", { name: "LTX-2.5" });
    fireEvent.contextMenu(screen.getAllByRole("button", { name: "Base" })[0], { button: 2 });
    expect(labels().slice(0, 2)).toEqual(["Open", "Turn off"]);
    act(() => fireEvent.click(item("Turn off")));
    fireEvent.contextMenu(screen.getByRole("button", { name: "Distilled" }), { button: 2 });
    expect(document.querySelector(".cm .hd")?.textContent).toBe("LTX-2.5 · Off");
    expect(labels().slice(0, 2)).toEqual(["Open", "Turn on"]);
    act(() => fireEvent.click(item("Turn on")));
    await waitFor(() => expect(calls).toEqual(["PUT qwen-image-2.1", "DELETE ltx-2.5"]));
  });

  it("the panel's first row is the On switch (M18)", async () => {
    const calls = start();
    await screen.findByRole("region", { name: "LTX-2.5" });
    fireEvent.click(screen.getByRole("button", { name: "Distilled" }));
    const panel = screen.getByRole("complementary", { name: "Selected model" });
    const sw = within(panel).getByRole("switch", { name: "On" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    await waitFor(() => expect(calls).toEqual(["DELETE ltx-2.5"]));
  });

  it("the last one turned on drops the Off filter; Magic's off read is read again", async () => {
    let off = true;
    let reads = 0;
    const at = (v: boolean) => () => ((off = v), { status: 204 });
    answer("GET", {
      "/v1/studio/models": () => ({
        data: { ...list, models: list.models.map((m) => (m.off ? { ...m, off } : m)) },
      }),
      "/v1/studio/workflows": () => (reads++, { data: { workflows: [] } }),
    });
    answer("PUT", { "/v1/studio/models/{model}/off": at(true) });
    answer("DELETE", { "/v1/studio/models/{model}/off": at(false) });
    render(<ModelsScreen tab="models" />);
    fireEvent.click(await screen.findByRole("button", { name: "Off 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Distilled" }));
    const sw = () =>
      within(screen.getByRole("complementary", { name: "Selected model" })).getByRole("switch", {
        name: "On",
      });
    fireEvent.click(sw());
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Off 1/ })).toBeNull());
    expect(reads).toBe(1);
    fireEvent.click(sw()); // off again: the chip comes back unpressed, every model listed
    const chip = await screen.findByRole("button", { name: "Off 1" });
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("region", { name: "Qwen Image 2.1" })).toBeTruthy();
    await waitFor(() => expect(reads).toBe(2));
  });
});
