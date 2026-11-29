// The menu coverage check (plan 46 §4): the items of a screen's menus against its actions.json `items`.
import actionsJson from "@/gen/actions.json";
import type { Item } from "@/components/context-menu";
import { allItems } from "@/lib/menu-press";

type Screens = Record<string, { items?: Record<string, { on: string[] }> }>;
const SCREENS = (actionsJson as unknown as { screens: Screens }).screens;

/** `*` stands for the part a thing names (a lane id, a model id with its dots). */
const matcher = (k: string) => new RegExp(`^${k.replace(/[.]/g, "\\.").replace(/\*/g, ".+")}$`);

/** Items with no id, ids not listed for `screen`, listed ids no menu reached (stale), and the ids seen. */
export function coverage(screen: string, menus: Item[][]) {
  const listed = Object.keys(SCREENS[screen].items ?? {});
  const res = listed.map((k) => [k, matcher(k)] as const);
  const items = menus.flatMap(allItems);
  const ids = [...new Set(items.flatMap((i) => (i.id ? [i.id] : [])))];
  return {
    noId: items.filter((i) => !i.id).map((i) => i.label),
    unlisted: ids.filter((id) => !res.some(([, r]) => r.test(id))),
    stale: res.filter(([, r]) => !ids.some((id) => r.test(id))).map(([k]) => k),
    ids,
  };
}
