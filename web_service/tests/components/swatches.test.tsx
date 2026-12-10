// @vitest-environment jsdom
// Plan 77 (docs/mock/IdeogramOptions.dc.html I4; ContextMenus "Create · a colour swatch"): Ideogram's palette as
// swatches. The widget is picked from the param's schema; + adds the system picker's colour on its change (not on
// every move); From image fills the free slots with the stage take's k-means colours, a colour already there skipped;
// × and the right-click menu (Copy hex, Remove; ids in actions.json) remove; at 16 + and From image are off.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Swatches } from "@/components/create/swatches";
import * as lib from "@/lib/swatches";
import { addColours, kmeans, swatchKey, swatchMenu } from "@/lib/swatches";
import type { Field, Raw } from "@/lib/workflow";
import type { S } from "@/lib/api";
import { coverage } from "./coverage";

vi.mock("@/lib/swatches", async (orig) => ({
  ...(await orig<typeof import("@/lib/swatches")>()),
  imageColours: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll(".cm").forEach((m) => m.parentElement?.remove());
});

const palette = {
  name: "palette",
  type: "rows",
  label: "Palette",
  default: [],
  min: 0,
  max: 16,
  item: { hex: { type: "string", label: "Colour", default: "#000000", min: 7, max: 7 } },
} as unknown as S<"ParamSchema">;
const field = {
  key: "encode.palette",
  node: "encode",
  param: palette,
  initial: [],
} as unknown as Field;

function mount(hexes: string[], image?: string) {
  let raw: Raw = hexes.map((hex) => ({ hex }));
  const onChange = vi.fn((_k: string, u: unknown) => {
    raw = u as Raw;
  });
  const r = render(<Swatches f={field} raw={raw} onChange={onChange} image={image} />);
  const last = () => (raw as { hex: string }[]).map((x) => x.hex);
  return { ...r, onChange, last };
}

describe("swatches lib", () => {
  it("is picked by a rows param of one 7-character string", () => {
    expect(swatchKey(palette)).toBe("hex");
    const refs = { ...palette, item: { image: "Image" } } as unknown as S<"ParamSchema">;
    expect(swatchKey(refs)).toBeUndefined();
    expect(swatchKey({ ...palette, type: "string" } as S<"ParamSchema">)).toBeUndefined();
  });

  it("k-means: the main colours, biggest first, upper case; transparent pixels skipped", () => {
    const px: number[] = [];
    const put = (n: number, c: number[], a = 255) => {
      for (let i = 0; i < n; i++) px.push(...c, a);
    };
    put(60, [230, 87, 46]);
    put(30, [31, 42, 68]);
    put(10, [243, 201, 105]);
    put(50, [0, 255, 0], 0);
    expect(kmeans(px, 3)).toEqual(["#E6572E", "#1F2A44", "#F3C969"]);
    expect(kmeans([], 5)).toEqual([]);
  });

  it("adds fill free slots only, a colour there skipped", () => {
    expect(addColours(["#AA0000"], ["#aa0000", "#00BB00", "#0000CC"], 2)).toEqual([
      "#AA0000",
      "#00BB00",
    ]);
  });

  it("the menu: Copy hex, Remove, ids listed under create", () => {
    const m = swatchMenu("#1F2A44", () => {});
    const c = coverage("create", [m.items]);
    expect(c.ids).toEqual(["swatch.copy_hex", "swatch.remove"]);
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    expect((m.items[2] as { keys?: string }).keys).toBeTruthy();
  });
});

describe("the swatches field", () => {
  it("+ adds the picker's colour on change, not on input", () => {
    const { onChange, last, container } = mount(["#E4572E"]);
    const input = container.querySelector('input[type="color"]') as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Add colour" }));
    input.value = "#2e8b8b";
    fireEvent.input(input);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent(input, new Event("change"));
    expect(last()).toEqual(["#E4572E", "#2E8B8B"]);
    // reset off the colour, so picking it again (after a remove) still fires change
    expect(input.value).toBe("#2e8b8a");
  });

  it("each swatch shows its hex; × removes it", () => {
    const { last } = mount(["#E4572E", "#1F2A44"]);
    const list = screen.getByRole("list", { name: "Palette" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((x) => x.getAttribute("aria-label")),
    ).toEqual(["#E4572E", "#1F2A44"]);
    expect(within(list).getByText("#1F2A44").getAttribute("role")).toBe("tooltip");
    fireEvent.click(screen.getByRole("button", { name: "Remove #E4572E" }));
    expect(last()).toEqual(["#1F2A44"]);
  });

  it("Delete on a focused swatch removes it", () => {
    const { last } = mount(["#E4572E", "#1F2A44"]);
    fireEvent.keyDown(screen.getByRole("listitem", { name: "#1F2A44" }), { key: "Delete" });
    expect(last()).toEqual(["#E4572E"]);
  });

  it("right-click: Copy hex copies, Remove removes", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const { last } = mount(["#E4572E", "#1F2A44"]);
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "#1F2A44" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy hex/ }));
    expect(writeText).toHaveBeenCalledWith("#1F2A44");
    fireEvent.contextMenu(screen.getByRole("listitem", { name: "#1F2A44" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Remove/ }));
    expect(last()).toEqual(["#E4572E"]);
  });

  it("From image fills the free slots from the take; off without one", async () => {
    vi.mocked(lib.imageColours).mockResolvedValue(["#E4572E", "#112233", "#445566"]);
    const { last } = mount(["#E4572E"], "https://x/take.png");
    fireEvent.click(screen.getByRole("button", { name: "From image" }));
    await waitFor(() => expect(last()).toEqual(["#E4572E", "#112233", "#445566"]));
    cleanup();
    mount([]);
    expect(screen.getByRole("button", { name: "From image" })).toHaveProperty("disabled", true);
  });

  it("at 16: + and From image off, 16 at most", () => {
    mount(
      Array.from({ length: 16 }, (_, i) => `#0000${(i + 16).toString(16).toUpperCase()}`),
      "u",
    );
    expect(screen.getByRole("button", { name: "Add colour" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "From image" })).toHaveProperty("disabled", true);
    expect(screen.getByText("16 at most")).toBeTruthy();
  });
});
