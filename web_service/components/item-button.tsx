"use client";
// A toolbar button drawn from a menu item (plan 46 §1): its icon, its label (or as the tooltip when the button shows
// the icon only), its keys, greyed with its reason, ticked when it is a toggle. So a toolbar button, a menu item and
// a shortcut are one object with one id, and the Assistant presses the id whichever the user would have used.
import { useEffect, useRef } from "react";
import type { Item, MenuItem } from "@/components/context-menu";

/** `"⌘Z"`, `"⇧⌘Z"`, `"⇧E"`, `"S"`, `"Space"`, `"Delete"` → aria-keyshortcuts ("Meta+Z Control+Z", "Shift+E"). */
export function ariaKeys(keys?: string): string | undefined {
  const k = parse(keys);
  if (!k) return undefined;
  const name = { " ": "Space", Backspace: "Delete" }[k.key] ?? k.key;
  const base = [k.shift && "Shift", name].filter(Boolean).join("+");
  return k.mod ? `Meta+${base} Control+${base}` : base;
}

type Keys = { mod: boolean; shift: boolean; key: string };
/** A shortcut as the menu shows it, else null (a value on the right such as "≈ 1:50" or "62%" is not a key). */
function parse(keys?: string): Keys | null {
  if (!keys) return null;
  // the Mac glyphs and the Windows words key() gives (Menus 1.6): ⇧⌫ or Shift+Del, ↵ or Enter, ⎋ or Esc
  const m =
    /^(⇧|Shift\+)?(⌘|Ctrl\+)?(⇧|Shift\+)?([A-Z0-9=−\-?]|Space|Delete|Del|⌫|Esc|⎋|↵|Enter)$/.exec(
      keys.trim(),
    );
  if (!m) return null;
  const key =
    (
      {
        "−": "-",
        Space: " ",
        "↵": "Enter",
        Esc: "Escape",
        "⎋": "Escape",
        "⌫": "Backspace",
        Delete: "Backspace",
        Del: "Backspace",
      } as Record<string, string>
    )[m[4]] ?? m[4];
  return { mod: !!m[2], shift: !!(m[1] || m[3]), key };
}

export function ItemButton({
  item,
  className,
  iconOnly = false,
  size = 16,
  glyph,
  name,
  after,
  title,
  toggle = "pressed",
  ...rest
}: {
  item: MenuItem;
  className?: string;
  /** the icon alone, the label (or `name`) as its accessible name */
  iconOnly?: boolean;
  size?: number;
  /** drawn instead of the item's icon (a board's own glyph) */
  glyph?: React.ReactNode;
  /** the accessible name when it is not the label ("Zoom to fit" for Fit) */
  name?: string;
  /** after the label (a key's kbd, an estimate) */
  after?: React.ReactNode;
  /** the tooltip when it says more than "label (keys)" */
  title?: string;
  /** how `checked` is said: a toggle (aria-pressed), a radio in a group (aria-checked, one tab stop), an open panel
   * (aria-expanded), or not at all */
  toggle?: "pressed" | "radio" | "expanded" | "none";
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title" | "name" | "type" | "onClick">) {
  const Icon = item.icon;
  // what it does, then why it is greyed
  const does =
    title ?? (item.keys && parse(item.keys) ? `${item.label} (${item.keys})` : item.label);
  const tip = item.off ? `${does} · ${item.off}` : does;
  const on = !!item.checked;
  return (
    <button
      type="button"
      className={className}
      data-item={item.id}
      disabled={!!item.off || !item.onPick}
      aria-label={iconOnly || name ? (name ?? item.label) : undefined}
      aria-pressed={toggle === "pressed" ? item.checked : undefined}
      aria-checked={toggle === "radio" ? on : undefined}
      aria-expanded={toggle === "expanded" ? on : undefined}
      role={toggle === "radio" ? "radio" : undefined}
      tabIndex={toggle === "radio" ? (on ? 0 : -1) : undefined}
      aria-keyshortcuts={ariaKeys(item.keys)}
      title={tip}
      onClick={item.onPick}
      {...rest}
    >
      {glyph ?? (Icon && <Icon size={size} aria-hidden />)}
      {!iconOnly && item.label}
      {after}
    </button>
  );
}

/** The key the event is, as parse names it: Delete is Backspace (the Mac's ⌫), + is = (⌘+ zooms as ⌘=). */
const keyName = (e: KeyboardEvent) =>
  e.key === "Delete"
    ? "Backspace"
    : e.key === "+"
      ? "="
      : e.key.length === 1
        ? e.key.toUpperCase()
        : e.key;

/** Binds each item's keys on the window while `on`: the same pick as its click, once. Not while typing in a field
 * (nor inside `skip`, a selector: a dialog, a popover); Space not on a focused button (its own click). An item
 * whose pick returns false did not take the key (the browser's own goes on: ⌘C with text selected). */
export function useItemKeys(
  items: Item[],
  on = true,
  skip = "input, textarea, select, [contenteditable]",
) {
  const ref = useRef(items);
  useEffect(() => {
    ref.current = items;
  });
  useEffect(() => {
    if (!on) return;
    const f = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof Element && t.closest(skip)) return;
      const key = keyName(e);
      if (key === " " && t instanceof Element && t.closest("button, [role=button], a")) return;
      for (const i of ref.current) {
        if (!i || i === "-" || i.off || !i.onPick) continue;
        const k = parse(i.keys);
        if (!k || k.key.toUpperCase() !== key.toUpperCase()) continue;
        // ? is Shift+/ on most layouts: its Shift is the key's own
        if (k.mod === (e.metaKey || e.ctrlKey) && (k.shift === e.shiftKey || k.key === "?")) {
          if ((i.onPick as () => unknown)() !== false) e.preventDefault();
          return;
        }
      }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [on, skip]);
}
