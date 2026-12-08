// @vitest-environment jsdom
// Magic's header and side panel (plan 62 P6a, RedesignMagicTimeline S1–S5, RedesignDialogs 4.7): the short canvas,
// a version's age, the stage chip and its menu, the shortcuts sheet in Mac and Windows caps, the docked player.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { StageChip, age, stageCount } from "@/components/magic/header";
import { MAGIC_SHORTCUTS, ShortcutsSheet, cap } from "@/components/shortcuts";
import { canvasShort } from "@/lib/magic";
import { stages } from "@/lib/magic-script";
import { sampleBoard } from "@/lib/magic-fixture";
import type { Act } from "@/components/magic/menus";

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

afterEach(() => {
  act(closeMenu);
  cleanup();
});

describe("the header's words", () => {
  it("the canvas by its nearest common shape, else its size", () => {
    expect(canvasShort({ width: 1920, height: 1080, fps: 24 })).toBe("16:9 · 24");
    expect(canvasShort({ width: 848, height: 480, fps: 24 })).toBe("16:9 · 24");
    expect(canvasShort({ width: 1080, height: 1920, fps: 30 })).toBe("9:16 · 30");
    expect(canvasShort({ width: 1000, height: 700, fps: 23.976 })).toBe("1000×700 · 23.976");
  });
  it("a version's age in short", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    expect(age("2026-12-08T11:59:30Z", now)).toBe("now");
    expect(age("2026-12-08T11:56:00Z", now)).toBe("4 min");
    expect(age("2026-12-06T12:00:00Z", now)).toBe("2 d");
  });
  it("a stage's short count", () => {
    const { doc } = sampleBoard();
    const counts = stages(
      doc,
      () => true,
      () => "0:42",
    ).map(stageCount);
    expect(counts.every((c) => !/ (scenes?|assets?|frames?) /.test(c))).toBe(true);
    expect(stageCount({ id: "sheets", name: "Sheets", count: "0 / 5", done: false })).toBe("0/5");
    expect(stageCount({ id: "script", name: "Script", count: "3 scenes", done: true })).toBe("3");
  });
});

describe("the stage chip (S1, MD1)", () => {
  it("names the first stage not done; its list ticks the done ones and opens one's page", () => {
    const a = { doc: sampleBoard().doc } as unknown as Act; // the chip reads only the board
    const onStage = vi.fn();
    render(<StageChip act={a} shotDone={() => false} onStage={onStage} />);
    const list = stages(
      a.doc,
      () => false,
      () => "",
    );
    const now = list.find((s) => !s.done)!;
    const chip = screen.getByRole("button", { name: `Stage: ${now.name} ${stageCount(now)}` });
    expect(chip.getAttribute("popovertarget")).toBe("magic-stages");
    const pop = document.getElementById("magic-stages")!;
    const rows = within(pop).getAllByRole("button", { hidden: true });
    expect(rows.map((r, i) => r.textContent!.includes(list[i].name))).toEqual(list.map(() => true));
    expect(rows.filter((r) => r.textContent!.startsWith("✓")).length).toBe(
      list.filter((s) => s.done).length,
    );
    fireEvent.click(rows[list.indexOf(now)]);
    expect(onStage).toHaveBeenCalledWith(now.id);
  });
});

describe("the shortcuts sheet (4.7)", () => {
  it("a key's cap on a Mac and elsewhere; the groups in the menu's order", () => {
    expect([
      cap("Mod", true),
      cap("Mod", false),
      cap("Delete", true),
      cap("Delete", false),
    ]).toEqual(["⌘", "Ctrl", "⌫", "Delete"]);
    expect(MAGIC_SHORTCUTS.map(([h]) => h)).toEqual([
      "Open",
      "Run",
      "Edit in time",
      "Organise",
      "Off · Delete",
      "Board",
    ]);
  });
  it("switches the caps between Mac and Windows", () => {
    render(<ShortcutsSheet open onClose={() => undefined} groups={MAGIC_SHORTCUTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Windows" }));
    expect(screen.getByLabelText("Ctrl D")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mac" }));
    expect(screen.getByLabelText("⌘ D")).toBeTruthy();
  });
});
