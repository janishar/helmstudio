// @vitest-environment jsdom
// Plan 77 (docs/mock/IdeogramAdvanced.dc.html A1, A3): the caption editor's palette From image, and `@` in an edit
// row picking a reference ("image n").
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CaptionEditor, openDraft, type Draft } from "@/components/create/caption";

vi.mock("@/lib/swatches", async (orig) => ({
  ...(await orig<typeof import("@/lib/swatches")>()),
  imageColours: async () => ["#112233", "#445566"],
}));

afterEach(cleanup);

function Editor({ start, image }: { start: Draft; image?: string }) {
  const [d, setD] = useState(start);
  return (
    <CaptionEditor
      d={d}
      setD={(f) => setD(f)}
      refs={[
        { label: "image 1", size: "832 × 1216" },
        { label: "image 2", size: "1344 × 768" },
      ]}
      size="832 × 1216"
      image={image}
      runText="Run"
      onCancel={() => undefined}
      onRun={() => undefined}
    />
  );
}

describe("CaptionEditor", () => {
  it("From image adds the stage image's colours to the palette; off without an image", async () => {
    const { unmount } = render(<Editor start={openDraft("", undefined, "a fox", false)} />);
    expect(screen.getByRole("button", { name: "From image" })).toHaveProperty("disabled", true);
    unmount();
    render(<Editor start={openDraft("", undefined, "a fox", false)} image="blob:x" />);
    fireEvent.click(screen.getByRole("button", { name: "From image" }));
    await waitFor(() =>
      expect(screen.getAllByRole("listitem").map((e) => e.getAttribute("aria-label"))).toEqual([
        "Remove #112233",
        "Remove #445566",
      ]),
    );
  });

  it("the colour picker adds one swatch when it closes, not one per move of the wheel", () => {
    const { container } = render(<Editor start={openDraft("", undefined, "a fox", false)} />);
    const picker = container.querySelector<HTMLInputElement>('input[type="color"]')!;
    for (const v of ["#101010", "#202020", "#303030"]) {
      picker.value = v;
      fireEvent.input(picker);
    }
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.change(picker, { target: { value: "#303030" } });
    expect(screen.getAllByRole("listitem").map((e) => e.getAttribute("aria-label"))).toEqual(["Remove #303030"]);
  });

  it("a new element opens for typing", () => {
    render(<Editor start={openDraft("", undefined, "a fox", false)} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Text" }));
    expect(screen.getByRole("textbox", { name: "Text" })).toBeTruthy();
  });

  it("Settings' colours are the caption's palette (text to image only)", () => {
    const d = openDraft("", undefined, "a fox", false, ["#112233"]);
    expect((d.c as { style_description?: { color_palette?: string[] } }).style_description?.color_palette).toEqual([
      "#112233",
    ]);
    expect("style_description" in openDraft("", undefined, "a fox", true, ["#112233"]).c).toBe(false);
  });

  it("@ in an edit row offers the references; a pick writes image n", () => {
    const d = openDraft("", undefined, "put the woman in the alley", true);
    const c = d.c as Extract<Draft["c"], { instruction_caption: unknown }>;
    c.instruction_caption.content_change_instructions.push({ type: "background", desc: "" });
    render(<Editor start={d} />);
    const change = screen.getByRole("group", { name: "Change" });
    fireEvent.click(within(change).getByRole("button", { expanded: false }));
    const box = within(change).getByRole("textbox", { name: "Description" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "the alley from @", selectionStart: 16 } });
    const pick = within(change).getByRole("listbox", { name: "Images" });
    fireEvent.click(within(pick).getByRole("option", { name: "image 2" }));
    expect(box.value).toBe("the alley from image 2");
    expect(within(change).queryByRole("listbox")).toBeNull();
  });
});
