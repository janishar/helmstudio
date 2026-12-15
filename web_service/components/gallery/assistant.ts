// The Gallery's screen actions and summary for the assistant (plan 18 §22.4, §22.5; contracts/tools/actions.json
// `gallery`): search, filters, sort and selection are lines; star and rename have Undo; delete is a card whose Yes
// is the same delete as the take menu's.
import { api, ok, type S } from "@/lib/api";
import { done, failed } from "@/lib/assistant";
import type { ScreenSpec } from "@/components/assistant/tools";
import type { Item } from "@/components/context-menu";
import { findItem, pick, refusal } from "@/lib/menu-press";
import { takeById, type LibraryAsk } from "@/components/assistant/library";
import type { Outcome } from "@/lib/assistant";
import { safeUrl } from "@/lib/format";
import type { Filter } from "@/lib/takes";

type Take = S<"Take">;
export type Order = NonNullable<Filter["order"]>;

export const ORDERS: Record<Order, string> = {
  newest: "Newest",
  oldest: "Oldest",
  starred: "Starred first",
  name: "Name",
  longest: "Longest",
};
/** The filter's kind in the chips' words (API 1.79: the sound classes; `audio` is every class). */
const KIND: Record<string, string> = {
  image: "Images",
  video: "Video",
  audio: "Audio",
  voice: "Voice",
  music: "Music",
  sound: "Sound",
};
const SOURCE: Record<string, string> = {
  create: "From Create",
  magic: "From Magic",
  pipeline: "From Pipelines",
  export: "From Timeline",
  upload: "Uploads",
  import: "Imports",
  frame: "Frames",
};

/** The filter in words: "Images · Starred". */
export const filterWords = (f: Filter, batch?: string, place?: (id: string) => string) =>
  [
    f.kind && KIND[f.kind],
    f.starred && "Starred",
    f.source && SOURCE[f.source],
    f.session_id && "Project",
    f.place && `Place · ${place?.(f.place) ?? f.place.slice(0, 8)}`,
    f.batch_id && `Batch · ${batch || f.batch_id.slice(0, 8)}`,
    f.stack_id && "Stack opened",
  ].filter(Boolean) as string[];

export type GalleryCtx = {
  q: string;
  setQ: (q: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  /** API 1.126: the Stack toggle */
  stacked?: boolean;
  setStacked?: (on: boolean) => void;
  /** API 1.139: the Stack names switch */
  byName?: boolean;
  setByName?: (on: boolean) => void;
  /** API 1.172: View ▾ › Group: Session (wins over the others) */
  bySession?: boolean;
  setBySession?: (on: boolean) => void;
  batchTitle?: string;
  /** API 1.126: a place's title by its id */
  placeTitle?: (id: string) => string;
  takes: Take[] | null;
  current?: Take | null;
  setCurrent: (id: string | null) => void;
  selecting: boolean;
  picked: Set<string>;
  pick: (ids: string[] | null) => void;
  replace: (t: Take) => void;
  remove: (ids: string[]) => void;
  push: (url: string) => void;
  /** opens Save as element or Save as look prefilled; resolves on its close */
  dialog: (a: LibraryAsk, progress: (text: string) => void) => Promise<Outcome>;
  /** plan 46: a take's right-click menu (gallery takeMenuOf); `then` selects it, `load` reads its offers */
  menu?: (t: Take) => {
    title: string;
    items: Item[];
    then?: () => void;
    load?: () => Promise<Item[]>;
  };
  /** Delete with Undo (plan 62 P3): brings back the takes a Delete hid, before its toast sends it */
  undoDelete?: () => void;
};

const patch = (id: string, body: S<"TakePatch">) =>
  ok(api.PATCH("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } }, body }));

export function galleryTools(c: GalleryCtx): ScreenSpec {
  const shown = c.takes ?? [];
  const name = (id: unknown) => shown.find((t) => t.id === id)?.title || "the take";
  const words = filterWords(c.filter, c.batchTitle, c.placeTitle);
  return {
    screen: "gallery",
    sees: [
      "Gallery",
      ...(c.q.trim() ? [`Search: ${c.q.trim()}`] : []),
      ...words,
      ...(c.filter.order && c.filter.order !== "newest" ? [`Sort: ${ORDERS[c.filter.order]}`] : []),
      `${shown.length} shown`,
    ],
    ids: { take_id: c.current?.id ?? "", batch_id: c.filter.batch_id ?? "" },
    examples: [
      { text: "Show my starred videos", sub: "filters the Gallery" },
      { text: "Find the takes of the rainy street", sub: "searches prompts" },
      { text: "Which of these four is sharpest?", sub: "looks at the takes" },
    ],
    // plan 46 phase 4 (owner: Create and the Gallery first): a take's menu by its id, `selection` the picked ones
    menu: (on) => {
      const id = on === "selection" ? ([...c.picked][0] ?? c.current?.id) : on;
      const t = c.takes?.find((x) => x.id === id) ?? (c.current?.id === id ? c.current : null);
      return t && c.menu ? c.menu(t) : null;
    },
    selected: () => (c.selecting && c.picked.size ? "selection" : (c.current?.id ?? null)),
    // owner pick 5 (2026-11-29): a dialog item may be filled and saved: Rename with value saves the name, as the
    // Rename dialog's Save does, with Undo; without value it opens the dialog. Delete opens the screen's confirm.
    press: async (on, id, value) => {
      const tid = on === "selection" ? ([...c.picked][0] ?? c.current?.id) : on;
      const t = c.takes?.find((x) => x.id === tid) ?? (c.current?.id === tid ? c.current : null);
      const m = t && c.menu ? c.menu(t) : null;
      if (!t || !m) return failed(`Press · no take ${on} here`);
      const items = m.load ? await m.load() : m.items;
      const f = findItem(items, id, [m.title]);
      const no = refusal(f, id, value);
      if (no) return no;
      const line = f!.path.join(" › ");
      if (id === "take.rename" && typeof value === "string" && value.trim()) {
        const was = t.title;
        c.replace(await patch(t.id, { title: value.trim() }));
        return done(`${line} · ${value.trim()}`, {
          undo: { undo: async () => c.replace(await patch(t.id, { title: was })) },
        });
      }
      m.then?.();
      pick(f!.item, value);
      // a Delete hides the takes and sends it when its toast ends: Undo brings them back meanwhile
      if ((id === "take.delete" || id === "takes.delete") && c.undoDelete)
        return done(line, { undo: { undo: c.undoDelete } });
      return done(line);
    },
    summary: () => ({
      search: c.q,
      filters: { ...c.filter, order: undefined },
      stack: !!c.stacked,
      group: c.bySession ? "session" : c.byName ? "name" : "none",
      sort: c.filter.order ?? "newest",
      selecting: c.selecting,
      selection: [...c.picked],
      current: c.current ? { id: c.current.id, title: c.current.title } : null,
      count_shown: shown.length,
      takes: shown.slice(0, 40).map((t) => ({
        id: t.id,
        title: t.title,
        kind: t.kind,
        ...(t.sound && { sound: t.sound }),
        source: t.source,
        starred: t.starred,
        created_at: t.created_at,
      })),
    }),
    actions: {
      search: ({ q }) => {
        const text = String(q ?? "").slice(0, 200);
        const prev = c.q;
        c.setQ(text);
        return done(text.trim() ? `Searched: ${text.trim()}` : "Cleared the search", {
          undo: { undo: () => c.setQ(prev), redo: () => c.setQ(text) },
        });
      },
      filter: ({ kind, source, starred, batch_id, stack, stack_id, place, group }) => {
        if (source !== undefined && !(String(source) in SOURCE))
          return failed(`Filter · source must be one of ${Object.keys(SOURCE).join(", ")}`);
        if (group !== undefined && group !== "none" && group !== "name" && group !== "session")
          return failed("Filter · group must be none, name or session");
        const f: Filter = {
          ...(kind ? { kind: kind as Filter["kind"] } : {}),
          ...(source ? { source: source as Filter["source"] } : {}),
          ...(starred ? { starred: true } : {}),
          ...(batch_id ? { batch_id: String(batch_id) } : {}),
          ...(stack_id ? { stack_id: String(stack_id) } : {}),
          ...(place ? { place: String(place) } : {}),
          ...(c.filter.order && { order: c.filter.order }),
        };
        const prev = c.filter;
        const wasStacked = !!c.stacked;
        const on = stack === undefined ? wasStacked : !!stack;
        const wasNamed = !!c.byName;
        const named = group === undefined ? wasNamed : group === "name";
        const wasSessions = !!c.bySession;
        const sessions = group === undefined ? wasSessions : group === "session";
        c.setFilter(f);
        if (on !== wasStacked) c.setStacked?.(on);
        if (named !== wasNamed) c.setByName?.(named);
        if (sessions !== wasSessions) c.setBySession?.(sessions);
        const w = [
          ...filterWords(f, c.batchTitle, c.placeTitle),
          ...(on !== wasStacked ? [on ? "Stacks on" : "Stacks off"] : []),
          ...(named !== wasNamed ? [named ? "Names on" : "Names off"] : []),
          ...(sessions !== wasSessions ? [sessions ? "By session" : "Sessions off"] : []),
        ];
        return done(w.length ? `Filtered: ${w.join(" · ")}` : "Showing every take", {
          undo: {
            undo: () => (
              c.setFilter(prev),
              c.setStacked?.(wasStacked),
              c.setByName?.(wasNamed),
              c.setBySession?.(wasSessions)
            ),
            redo: () => (
              c.setFilter(f),
              c.setStacked?.(on),
              c.setByName?.(named),
              c.setBySession?.(sessions)
            ),
          },
        });
      },
      sort: ({ order }) => {
        const o = order as Order;
        const prev = c.filter;
        const f = { ...c.filter, order: o === "newest" ? undefined : o };
        c.setFilter(f);
        return done(`Sorted: ${ORDERS[o]}`, {
          undo: { undo: () => c.setFilter(prev), redo: () => c.setFilter(f) },
        });
      },
      select: ({ take_ids }) => {
        const ids = [...new Set((take_ids as string[]) ?? [])];
        const missing = ids.filter((id) => !shown.some((t) => t.id === id));
        if (missing.length) return failed(`Select · ${missing.length} not shown here`);
        if (ids.length <= 1) {
          c.pick(null);
          c.setCurrent(ids[0] ?? null);
          return done(ids.length ? `Selected ${name(ids[0])}` : "Cleared the selection");
        }
        c.pick(ids);
        return done(`Selected ${ids.length} takes`);
      },
      star: async ({ take_id, on }) => {
        const id = String(take_id);
        const set = async (v: boolean) => c.replace(await patch(id, { starred: v }));
        await set(!!on);
        return done(`${on ? "Starred" : "Unstarred"} ${name(id)}`, {
          undo: { undo: () => set(!on), redo: () => set(!!on) },
        });
      },
      rename: async ({ take_id, title }) => {
        const id = String(take_id);
        const old = shown.find((t) => t.id === id)?.title;
        const t = await patch(id, { title: String(title).trim() });
        c.replace(t);
        return done(`Renamed: ${t.title}`, {
          undo: {
            undo: async () => old && c.replace(await patch(id, { title: old })),
            redo: async () => c.replace(await patch(id, { title: t.title })),
          },
        });
      },
      saveAsPipeline: async ({ take_id }) => {
        const p = await ok(
          api.POST("/v1/studio/takes/{take_id}/pipeline", {
            params: { path: { take_id: String(take_id) } },
            body: {},
          }),
        );
        c.push(`/pipelines/${p.id}`);
        return done(`Saved as pipeline · ${p.title}`, { result: { pipeline_id: p.id } });
      },
      saveAsElement: async ({ take_id, handle }, { progress, auto }) => {
        const t = await takeById(take_id, shown);
        if (!t) return failed("Save as element · no such take");
        if (t.kind !== "image") return failed("Save as element · an element's pictures are images");
        const h = handle === undefined ? undefined : String(handle).replace(/^@/, "");
        return c.dialog({ kind: "element", takes: [t], handle: h, auto }, progress);
      },
      saveAsLook: async ({ take_id, name }, { progress, auto }) => {
        const t = await takeById(take_id, shown);
        if (!t) return failed("Save as look · no such take");
        return c.dialog(
          { kind: "look", take: t, name: name as string | undefined, auto },
          progress,
        );
      },
      delete: ({ take_ids }) => {
        const ids = [...new Set(take_ids as string[])];
        const n = ids.length;
        const list = ids.map((id) => shown.find((t) => t.id === id));
        const titles = list.map((t, i) => t?.title || `take ${i + 1}`);
        return {
          card: {
            kind: "delete",
            title: `Delete ${n === 1 ? titles[0] : `${n} takes`}?`,
            rows: [
              ["Goes", titles.join(", ").slice(0, 300)],
              ["Stays", "every other take in the Gallery"],
            ],
            thumbs: list.flatMap((t) => (t?.thumb_url ? [safeUrl(t.thumb_url) ?? ""] : [])),
            tags: [],
            go: n === 1 ? "DELETE" : `DELETE ${n}`,
            danger: true,
            fine: "This can't be undone. Same as Delete on the take menu.",
          },
          yes: async () => {
            const r = await Promise.allSettled(
              ids.map((id) =>
                ok(api.DELETE("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } })),
              ),
            );
            const gone = ids.filter((_, i) => r[i].status === "fulfilled");
            c.remove(gone);
            return gone.length === n
              ? done(`Deleted ${n === 1 ? titles[0] : `${n} takes`}`)
              : failed(`Deleted ${gone.length} of ${n} · the rest failed`);
          },
        };
      },
    },
  };
}
