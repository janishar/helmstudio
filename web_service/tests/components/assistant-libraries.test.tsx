// @vitest-environment jsdom
// Create's libraries as the Assistant's actions (plan 46): while a picker is open its things answer menu and press
// (Create's own the rest); a Delete opens the picker's inline confirm and deletes nothing; a Rename with a value is
// filled and saved (owner pick 5).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import loraList from "../../../contracts/fixtures/http/LoraList.valid.json";
import { closeMenu } from "@/components/context-menu";
import { Registry, ToolsContext } from "@/components/assistant/tools";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import { api, type S } from "@/lib/api";
import { reloadLibrary } from "@/lib/library";
import { reloadLoras } from "@/lib/lora-library";
import { answer } from "./helpers";
import { coverage } from "./coverage";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/shell", () => ({
  useUser: () => ({ id: "u1", roles: ["user"] }),
  useAssistantApi: () => null,
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { LoraPicker } = await import("@/components/create/loras");
const { ElementsPicker } = await import("@/components/create/elements");

const out = (o: Outcome | Asked) => {
  if (asked(o)) throw new Error("a card");
  return o;
};
const reg = () => {
  const r = new Registry();
  r.setPath("/");
  return r;
};
const MINE = "2c4e6a8b-1d3f-4a5b-9c7d-0e2f4a6b8c10";

describe("Create's libraries as actions", () => {
  it("a LoRA: Rename with a value saves it; Delete opens its inline confirm, nothing deleted", async () => {
    const patches: unknown[] = [];
    const deletes: string[] = [];
    answer("GET", { "/v1/studio/loras": () => ({ data: loraList }) });
    vi.spyOn(api, "PATCH").mockImplementation(((_: string, init: { body: unknown }) => {
      patches.push(init.body);
      return Promise.resolve({
        data: { ...loraList.loras[0], ...(init.body as object) },
        error: undefined,
        response: new Response(null, { status: 200 }),
      });
    }) as never);
    vi.spyOn(api, "DELETE").mockImplementation(((p: string) => {
      deletes.push(p);
      return Promise.resolve({
        data: undefined,
        error: undefined,
        response: new Response(null, { status: 204 }),
      });
    }) as never);
    await reloadLoras();
    const r = reg();
    // Create under the picker (registered first, as it mounts first)
    r.register(() => ({
      screen: "create",
      sees: ["Create"],
      summary: () => ({ view: "form" }),
      actions: {},
      menu: (on) =>
        on === "t1" ? { title: "Take", items: [{ id: "take.open", label: "Open" }] } : null,
      selected: () => "t1",
    }));
    render(
      <ToolsContext value={r}>
        <LoraPicker
          open
          onClose={() => undefined}
          family="qwen-image"
          max={4}
          taken={[]}
          onPick={() => undefined}
        />
      </ToolsContext>,
    );
    await screen.findByText("my-sketch-style");
    const spec = r.current()!.spec;
    expect(spec.sees).toEqual(["Create · Add LoRA"]);
    const menus = (loraList.loras as S<"Lora">[]).map((l) => spec.menu!(l.id)?.items ?? []);
    const c = coverage("create", menus);
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    const renamed = out(await act(() => r.press(MINE, "lora.rename", "pencil")));
    expect(renamed.text).toBe("my-sketch-style › Rename… · pencil");
    expect(patches).toEqual([{ name: "pencil" }]);
    // review of plan 46: never done when nothing was saved: 80 characters at most, a refused save says why
    const long = await act(() => r.press(MINE, "lora.rename", "x".repeat(81)));
    expect(long).toMatchObject({ status: "failed" });
    expect(patches).toHaveLength(1);
    vi.mocked(api.PATCH).mockResolvedValueOnce({
      data: undefined,
      error: { detail: "Name taken" },
      response: new Response(null, { status: 409 }),
    } as never);
    const no = await act(() => r.press(MINE, "lora.rename", "taken"));
    expect(no).toMatchObject({ status: "failed", text: "pencil › Rename… · Name taken" });
    // the picker over Create: Create keeps its selection's items, the picker's own menu is in the summary
    const s = r.summary();
    expect(s.items).toMatchObject({ on: "t1", title: "Take" });
    expect((s.fields as unknown as { picker: { title: string } }).picker.title).toBe(
      "Create · Add LoRA",
    );

    // Delete with Undo: hidden at once, nothing deleted until the toast ends; the line's Undo brings it back
    const gone = out(await act(() => r.press(MINE, "lora.delete")));
    expect(gone.text).toMatch(/^Deleted · .+ › Delete$/);
    expect(screen.getByText(/^Deleted /)).toBeTruthy();
    expect(deletes).toEqual([]);
    act(() => void gone.undo?.undo());
    expect(screen.queryByText(/^Deleted /)).toBeNull();
  });

  it("an element: its menu by id; Delete hides it at once, the line's Undo brings it back", async () => {
    const el = {
      id: "e1",
      kind: "element",
      group: "character",
      name: "Fox",
      handle: "fox",
      text: "",
      images: [],
      thumb_url: null,
      version: 1,
      created_at: "2026-11-21T10:00:00Z",
      updated_at: "2026-11-21T10:00:00Z",
      source: "mine",
      family: null,
      loras: [],
      needs: [],
    };
    answer("GET", {
      "/v1/studio/library": ({ params }) => {
        const k = (params as { query: { kind: string } }).query.kind;
        return { data: { items: k === "element" ? [el] : [] } };
      },
    });
    await reloadLibrary();
    const r = reg();
    render(
      <ToolsContext value={r}>
        <ElementsPicker open onClose={() => undefined} onInsert={() => undefined} inPrompt={[]} />
      </ToolsContext>,
    );
    await screen.findByText("@fox");
    expect(coverage("create", [r.current()!.spec.menu!("e1")!.items]).unlisted).toEqual([]);
    const gone = out(await act(() => r.press("e1", "element.delete")));
    expect(gone.text).toBe("Deleted · @fox · Fox › Delete");
    expect(screen.queryByText("@fox")).toBeNull();
    act(() => void gone.undo?.undo());
    expect(await screen.findByText("@fox")).toBeTruthy();
  });
});
