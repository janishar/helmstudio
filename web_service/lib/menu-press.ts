// The menu as the Assistant's action list (plan 46 §1, API 1.118): a screen's menu builders give the same items the
// user sees; `menu` lists them by their hand-written ids, `press` finds one again at press time and picks it, refused
// with its own greyed reason. Pure: the screen's wrap (cards for what spends, Undo) sits around the pick.
import type { Item, MenuItem } from "@/components/context-menu";
import { giveName } from "@/components/name-dialog";
import { done, failed, type Outcome } from "@/lib/assistant";

/** An item as `menu` answers it (AssistantScreen `items` too): one with no id is not listed. */
export type ItemView = {
  id: string;
  label: string;
  keys?: string;
  off?: string;
  checked?: boolean;
  danger?: boolean;
  yours?: boolean;
  /** a length typed in its popover: what it holds and its range */
  value?: { title: string; value: number; min: number; max: number; unit: string };
  /** a submenu: its items (`depth` levels), else how many it has */
  items?: ItemView[];
  more?: number;
};

const real = (i: Item): i is MenuItem => !!i && i !== "-" && !i.heading && !i.loading;
const keysOf = (i: MenuItem) =>
  [i.meta, i.keys].filter((x) => x && x !== i.off).join(" · ") || undefined;

/** The items with ids, `depth` levels of submenus (deeper ones counted in `more`). */
export function itemList(items: Item[], depth = 9): ItemView[] {
  return items.filter(real).flatMap((i): ItemView[] => {
    if (!i.id) return [];
    const subs = i.items?.filter(real) ?? [];
    return [
      {
        id: i.id,
        label: i.label,
        // Menus 1.4: the value column (meta) goes as keys too, "its shortcut, or a value shown on the right"
        ...(keysOf(i) && { keys: keysOf(i) }),
        ...(i.off && { off: i.off }),
        ...(i.checked !== undefined && { checked: i.checked }),
        ...(i.danger && { danger: true }),
        ...(i.yours && { yours: true }),
        ...(i.seconds && {
          value: {
            title: i.seconds.title,
            value: i.seconds.value,
            min: i.seconds.min ?? 0,
            max: i.seconds.max,
            unit: i.seconds.unit ?? "s",
          },
        }),
        ...(subs.length &&
          (depth > 0 ? { items: itemList(subs, depth - 1) } : { more: subs.length })),
      },
    ];
  });
}

/** Every id in the items, submenus included (the coverage test, and `press`'s search). */
export const allItems = (items: Item[]): MenuItem[] =>
  items.filter(real).flatMap((i) => [i, ...allItems(i.items ?? [])]);

/** The item `id` and the path of labels to it ("Shot 2 › Fit › Fill"), else null. */
export function findItem(
  items: Item[],
  id: string,
  path: string[] = [],
): { item: MenuItem; path: string[] } | null {
  for (const i of items.filter(real)) {
    if (i.id === id) return { item: i, path: [...path, i.label] };
    const sub = findItem(i.items ?? [], id, [...path, i.label]);
    if (sub) return sub;
  }
  return null;
}

/** Why `press` would not pick it, else null: not there, greyed (its own reason), yours, a submenu, no value. */
export function refusal(
  found: { item: MenuItem; path: string[] } | null,
  id: string,
  value?: unknown,
): Outcome | null {
  if (!found) return failed(`Press · no item ${id} on this menu: read it with menu first`);
  const { item, path } = found;
  const line = path.join(" › ");
  if (item.off) return failed(`${line} · greyed: ${item.off}`);
  if (item.yours) return failed(`${line} · this one is yours: ${item.label}`);
  if (item.seconds) {
    const v = Number(value);
    const min = item.seconds.min ?? 0;
    if (value === undefined || !Number.isFinite(v) || v < min || v > item.seconds.max)
      return failed(
        `${line} · value: a number from ${min} to ${item.seconds.max} ${item.seconds.unit ?? "s"}`,
      );
    return null;
  }
  if (!item.onPick) return failed(`${line} · a submenu: press one of its items`);
  return null;
}

/** Picks it as the user would (a length set with `value`; a name asked with askName answered with `value`). */
export function pick(item: MenuItem, value?: unknown) {
  if (item.seconds) return item.seconds.onSet(Number(value));
  giveName(typeof value === "string" ? value : null);
  try {
    item.onPick!();
  } finally {
    if (typeof value === "string") queueMicrotask(() => giveName(null)); // not asked: no stale name for later
  }
}

/** `press` with no wrap of its own: refuse, else pick; its line is the path in the menu's words. */
export function pressItem(title: string, items: Item[], id: string, value?: unknown): Outcome {
  const f = findItem(items, id, title ? [title] : []);
  const no = refusal(f, id, value);
  if (no) return no;
  pick(f!.item, value);
  return done(f!.path.join(" › "));
}
