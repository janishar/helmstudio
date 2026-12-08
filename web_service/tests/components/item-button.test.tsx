// @vitest-environment jsdom
// A toolbar button and a shortcut drawn from a menu item (plan 46 phase 4): one object, one id; the Timeline's ?
// sheet lists its Tools group from the tool row's items.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Undo2 } from "lucide-react";
import { ItemButton, ariaKeys, useItemKeys } from "@/components/item-button";
import { keysOf, sheetOf, timelineGroups } from "@/components/timeline/tools";
import type { MenuItem } from "@/components/context-menu";

afterEach(cleanup);

describe("ItemButton and useItemKeys", () => {
  it("renders the item: icon, name, keys, greyed with why, ticked", () => {
    const onPick = vi.fn();
    const undo: MenuItem = { id: "board.undo", label: "Undo", icon: Undo2, keys: "⌘Z", onPick };
    const { rerender } = render(<ItemButton item={undo} iconOnly />);
    const b = screen.getByRole("button", { name: "Undo" });
    expect(b.getAttribute("data-item")).toBe("board.undo");
    expect(b.getAttribute("title")).toBe("Undo (⌘Z)");
    expect(b.getAttribute("aria-keyshortcuts")).toBe("Meta+Z Control+Z");
    fireEvent.click(b);
    expect(onPick).toHaveBeenCalledTimes(1);
    rerender(<ItemButton item={{ ...undo, off: "Nothing to undo" }} iconOnly />);
    expect(b.hasAttribute("disabled")).toBe(true);
    // what it does, then why it is greyed (review of plan 46)
    expect(b.getAttribute("title")).toBe("Undo (⌘Z) · Nothing to undo");
    rerender(<ItemButton item={{ ...undo, off: "Nothing to run" }} title="Runs every block" />);
    expect(b.getAttribute("title")).toBe("Runs every block · Nothing to run");
    rerender(<ItemButton item={{ id: "board.snap", label: "Snap", checked: true, onPick }} />);
    expect(screen.getByRole("button", { name: "Snap" }).getAttribute("aria-pressed")).toBe("true");
    expect(ariaKeys("⇧E")).toBe("Shift+E");
    expect(ariaKeys("≈ 1:50")).toBeUndefined(); // a value on the right is no key
  });

  it("binds each item's keys, not while typing, not when greyed", () => {
    const split = vi.fn();
    const off = vi.fn();
    function Keys() {
      useItemKeys([
        { id: "clip.split", label: "Split", keys: "S", onPick: split },
        { id: "clip.off", label: "Turn off", keys: "⇧E", off: "Nothing selected", onPick: off },
      ]);
      return <input aria-label="name" />;
    }
    render(<Keys />);
    fireEvent.keyDown(window, { key: "s" });
    expect(split).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "s" });
    expect(split).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "E", shiftKey: true });
    expect(off).not.toHaveBeenCalled();
  });
});

describe("the ? sheet from the tool row's items", () => {
  it("lists the Tools group from the items, the board's words where it has them", () => {
    const groups = sheetOf([
      { id: "tool.select", label: "Select", keys: "A", onPick: () => undefined },
      { id: "tool.trim", label: "Trim", keys: "T", onPick: () => undefined },
      { id: "tool.snapping", label: "Snapping", keys: "N", onPick: () => undefined },
    ]);
    const [h, rows] = groups[0];
    expect(h).toBe("Tools");
    expect(rows[0]).toEqual(["A", "Select"]);
    expect(rows[1]).toEqual(["T", "Trim · roll · slip (⌥ slide)"]);
    expect(rows.map(([k]) => k)).toContain("Esc"); // no button: kept from the board
    expect(groups.flatMap(([, r]) => r.map(([k]) => k)).filter((k) => k === "N")).toHaveLength(1);
  });

  it("a key of a combined row (zoom) is not listed again, on a Mac or off it (review of plan 46)", () => {
    for (const m of ["⌘", "Ctrl+"]) {
      const [[, rows]] = sheetOf([
        { id: "zoom.out", label: "Zoom out", keys: `${m}−`, onPick: () => undefined },
        { id: "zoom.in", label: "Zoom in", keys: `${m}=`, onPick: () => undefined },
      ]);
      expect(rows.map(([, d]) => d)).not.toContain("Zoom in");
      expect(rows.map(([, d]) => d)).not.toContain("Zoom out");
    }
  });
});

describe("the Timeline on the shared sheet (plan 62 TD11)", () => {
  it("each key as the shared sheet's caps", () => {
    expect(keysOf("⇧⌘Z")).toEqual(["Shift", "Mod", "Z"]);
    expect(keysOf("⌥[ ⌥]")).toEqual(["Option", "[", "Option", "]"]);
    expect(keysOf("Ctrl+B")).toEqual(["Mod", "B"]);
    expect(keysOf("Space")).toEqual(["Space"]);
    expect(keysOf("Esc")).toEqual(["Escape"]);
    expect(keysOf("J K L")).toEqual(["J", "K", "L"]);
    expect(keysOf("⌃ wheel")).toEqual(["Control", "wheel"]);
  });

  it("the groups in the sheet's order, the word then its keys", () => {
    const groups = timelineGroups();
    expect(groups.map(([h]) => h)).toEqual(["Play", "Edit", "Mark", "Tools", "View", "Sequence"]);
    expect(groups[1][1]).toContainEqual(["Split", ["S"]]);
  });
});
