"use client";
// Our own right-click menu (alpha.5 item 17, docs/mock/ContextMenus.dc.html, plan 36 §43): one shared menu in the app's
// menu look. A place opens it from its onContextMenu (`openMenu(e, { title, items })`); everywhere else
// `installMenus` (the root layout) gives text fields theirs (Cut, Copy, Paste, Select all, Insert @…, and the Mac
// app's spelling) and empty space none. Shift + right-click is always the browser's own menu. The menu key and ⇧F10
// open it on the focused element (in a field, at its corner). Opens at the pointer, kept on screen; ↑ ↓, → ←
// (submenus), Enter, Esc, a typed letter; focus goes back where it was.
import { useLayoutEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AtSign,
  BookPlus,
  ClipboardPaste,
  Copy,
  Scissors,
  TextSelect,
  Volume2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { desktop } from "@/lib/desktop";
import { useHydrated } from "@/lib/hydrated";
import { matches, NoMatch, SearchField } from "@/components/search";

export type MenuItem = {
  /** a stable dotted name written in the builder ("block.turn_off", "clip.split"), never taken from the label: the
   * Assistant presses it (plan 46, API 1.118) */
  id?: string;
  /** yours only (plan 18 decision 6: uploads, Export file, keys…): the Assistant may point at it, never press it */
  yours?: boolean;
  label: string;
  icon?: LucideIcon;
  /** the shortcut shown on the right ("S", "⌘X"), bound to that key */
  keys?: string;
  /** a value shown on the right, before the key ("≈ 2 min · 109k", "62%", "−3 dB"; Menus 1.4) */
  meta?: string;
  onPick?: () => void;
  /** greyed, with this reason in our own tip on hover and key focus (Menus 1.5) */
  off?: string;
  /** red; danger items go last */
  danger?: boolean;
  /** a toggle: ticked when true */
  checked?: boolean;
  /** a submenu (›) */
  items?: Item[];
  /** the Mac app's spelling suggestions */
  bold?: boolean;
  /** a section's name inside the menu (ModelFolders 5c "Copies on mac"): not an item */
  heading?: boolean;
  /** a skeleton row while a submenu's rows are read (Menus 1.3): not an item */
  loading?: boolean;
  /** a length in seconds typed in a small popover beside the menu, with quick picks (AudioFades frame 4: Fade in…) */
  seconds?: Seconds;
};
export type Seconds = {
  title: string;
  value: number;
  picks: number[];
  max: number;
  /** default 0 */
  min?: number;
  /** default "s" (the Duck music amount: "dB") */
  unit?: string;
  note: string;
  onSet: (s: number) => void;
  /** a slider from min to max with Reset to this value (Menus 1.8: Level −3 dB ›), not a typed length */
  slider?: { reset: number };
};
/** "-" is a separator; false / null / undefined are left out (`cond && {…}`). */
export type Item = MenuItem | "-" | false | null | undefined;

/** The shared group order (Menus 1.2, TakeDialogs G7): Open · Play · Full screen, Run, Take (What went in, edits),
 * Edit in time, Links (Use in ›, Add to timeline), Organise (Star, Rename, Save as… ›, Download), Turn off · Delete. */
export type Groups = {
  open?: Item[];
  run?: Item[];
  take?: Item[];
  time?: Item[];
  links?: Item[];
  organise?: Item[];
  end?: Item[];
};
const ORDER = ["open", "run", "take", "time", "links", "organise", "end"] as const;
/** The groups in the shared order, a separator between two that have items. */
export const menuGroups = (g: Groups): Item[] =>
  ORDER.map((k) => (g[k] ?? []).filter(Boolean))
    .filter((xs) => xs.length)
    .flatMap((xs, n) => (n ? ["-" as const, ...xs] : xs));
/** `beside`: a click opens it to the right of the panel the button sits in, bottom-aligned with the button (the rail's
 * Setup gear), not under the button over its neighbours */
/** `find`: a SearchField at the top (the field focused); the items before the first "-" are a list of about 8 rows that
 * scrolls and filters by label and keys (a head stays while a row under it matches), the rest stay put (Revoice's
 * Voice for: the voices, then Any take… and Keep as is) */
export type Menu = {
  title?: string;
  items: Item[];
  beside?: boolean;
  find?: { label: string; what: string };
};
export type MenuHandle = { update: (m: Menu) => void };

type Open = {
  root: Root;
  el: HTMLDivElement;
  back: Element | null;
  menu: Menu;
  x: number;
  y: number;
  kbd: boolean;
  /** the ⋯ (or chip) whose click opened it: aria-expanded while open, a second click closes (Menus 1.9) */
  trigger: Element | null;
};
let open: Open | null = null;
// the trigger whose press just closed its own menu: the click after that press does not open it again
let shut: { el: Element; t: number } | null = null;

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
/** ⌘X on a Mac, Ctrl+X elsewhere. */
export const mod = (k: string) => (isMac() ? `⌘${k}` : `Ctrl+${k}`);
/** `mod(k)` as text in a render: the server's spelling while hydrating, the platform's after (no mismatch). */
export function Mod({ k }: { k: string }) {
  return useHydrated() ? mod(k) : `Ctrl+${k}`;
}
const KEYS: Record<string, [string, string]> = {
  Delete: ["⌫", "Del"],
  Enter: ["↵", "Enter"],
  Escape: ["⎋", "Esc"],
  Shift: ["⇧", "Shift"],
  Option: ["⌥", "Alt"],
};
/** A key's glyph on a Mac, its word elsewhere (Menus 1.6): key("Delete") is ⌫ or Del, key("Delete", "Shift") ⇧⌫. */
export const key = (k: string, ...mods: string[]) =>
  [...mods, k].map((x) => KEYS[x]?.[isMac() ? 0 : 1] ?? x).join(isMac() ? "" : "+");

/** Closes the open menu; focus goes back where it was. */
export function closeMenu() {
  const o = open;
  if (!o) return;
  open = null;
  o.trigger?.setAttribute("aria-expanded", "false");
  o.root.unmount();
  o.el.remove();
  if (o.back instanceof HTMLElement && o.back.isConnected) o.back.focus({ preventScroll: true });
}

type Ev = {
  shiftKey: boolean;
  button: number;
  detail: number;
  type: string;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  preventDefault: () => void;
};

/** Opens `menu` for a contextmenu event (at the pointer) or a ⋯ button's click (under the button). Shift: the
 * browser's own menu, nothing opens (null). The handle's update redraws it (items read after opening). */
export function openMenu(e: Ev, menu: Menu, keep = false): MenuHandle | null {
  if (e.shiftKey && e.type === "contextmenu") return null;
  // the Mac app reads its spelling from Electron's context-menu event, which a cancelled event never fires
  if (!keep) e.preventDefault();
  const click = e.type !== "contextmenu";
  const r =
    click && e.currentTarget instanceof Element ? e.currentTarget.getBoundingClientRect() : null;
  // a contextmenu from the keyboard (the menu key, ⇧F10) has no right button; a ⋯ clicked with Enter no detail
  const kbd = click ? e.detail === 0 : e.button !== 2;
  const trigger = click && e.currentTarget instanceof Element ? e.currentTarget : null;
  // the press on its own ⋯ closed it (outside, below): this click only closes, no flicker of a reopen
  const again = trigger && shut?.el === trigger && performance.now() - shut.t < 1000;
  shut = null;
  if (again) {
    if (!keep) e.preventDefault();
    return null;
  }
  closeMenu();
  const target = e.target instanceof Element ? e.target : null;
  // inside a modal dialog or a popover the menu goes in it, so it is neither inert nor a click outside it
  const host = target?.closest("dialog[open], [popover]") ?? document.body;
  const el = document.createElement("div");
  host.appendChild(el);
  const o: Open = {
    root: createRoot(el),
    el,
    back: document.activeElement,
    menu,
    // beside: past the right edge of the button's panel; the bottom edge flips it up to sit level with the button
    x: r
      ? menu.beside
        ? (target?.closest(".panel") ?? (e.currentTarget as Element)).getBoundingClientRect()
            .right + 8
        : r.left
      : e.clientX,
    y: r ? (menu.beside ? r.bottom : r.bottom + 4) : e.clientY,
    kbd,
    trigger,
  };
  trigger?.setAttribute("aria-expanded", "true");
  open = o;
  draw(o);
  return { update: (m) => open === o && ((o.menu = m), draw(o)) };
}

function draw(o: Open) {
  o.root.render(<MenuRoot o={o} />);
}

const pick = (it: MenuItem) => {
  closeMenu();
  it.onPick?.();
};

function MenuRoot({ o }: { o: Open }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: o.x, y: o.y });
  // the tight corner points at the anchor (Menus 1.7): top-left when it opens down and right, else the flipped one
  const corner = `${at.y < o.y ? "up" : "down"}-${at.x < o.x ? "left" : "right"}`;
  // kept on screen: flips left or up near an edge
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    try {
      m.showPopover?.();
    } catch {
      /* not supported, or shown already */
    }
    const r = m.getBoundingClientRect();
    const x = o.x + r.width > innerWidth - 4 ? Math.max(4, o.x - r.width) : o.x;
    const y = o.y + r.height > innerHeight - 4 ? Math.max(4, o.y - r.height) : o.y;
    if (x !== at.x || y !== at.y) setAt({ x, y });
  }, [o.x, o.y, o.menu, at.x, at.y]);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    // the list takes focus (the outer div can't), so ↑ ↓, a letter and Esc work after a right-click too
    // a find menu: its field (typing filters at once)
    const field = m.querySelector<HTMLElement>(".cm-sf input");
    const first = m.querySelector<HTMLElement>('[data-lv="0"]');
    const list = m.querySelector<HTMLElement>('[role="menu"]');
    (field ?? (o.kbd && first ? first : (list ?? m))).focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (o.el.contains(e.target as Node)) return;
      if (e.type === "pointerdown" && o.trigger?.contains(e.target as Node))
        shut = { el: o.trigger, t: performance.now() };
      closeMenu();
    };
    const gone = () => closeMenu();
    // a scroll queued before the menu opened (the strip scrolled to the tile right-clicked) is dispatched in the next
    // frame, ahead of its animation callbacks: only a scroll after that closes the menu
    let armed = false;
    const arm = requestAnimationFrame(() => (armed = true));
    const scrolled = (e: Event) => armed && outside(e);
    addEventListener("pointerdown", outside, true);
    addEventListener("scroll", scrolled, true);
    addEventListener("blur", gone);
    addEventListener("resize", gone);
    return () => {
      cancelAnimationFrame(arm);
      removeEventListener("pointerdown", outside, true);
      removeEventListener("scroll", scrolled, true);
      removeEventListener("blur", gone);
      removeEventListener("resize", gone);
    };
  }, [o]);
  return (
    <div
      ref={ref}
      // the top layer, over dialogs and popovers, where the browser has it
      popover={"showPopover" in HTMLElement.prototype ? "manual" : undefined}
      className="cm"
      data-corner={corner}
      style={{ left: at.x, top: at.y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <List items={o.menu.items} title={o.menu.title} lv={0} find={o.menu.find} />
    </div>
  );
}

function List({
  items,
  title,
  lv,
  onBack,
  focusFirst,
  find,
  onEnter,
}: {
  items: Item[];
  title?: string;
  lv: number;
  onBack?: () => void;
  onEnter?: () => void;
  focusFirst?: boolean;
  find?: Menu["find"];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<{ i: number; focus: boolean } | null>(null);
  const [left, setLeft] = useState(false);
  const [q, setQ] = useState("");
  // hover intent (Menus 1.1): a submenu opens after 100 ms; moving toward the open one (inside the triangle from the
  // pointer to its near edge) keeps it 250 ms; → ↵ and a click open at once
  const timer = useRef(0);
  const pts = useRef<{ x: number; y: number }[]>([]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  const towardSub = () => {
    const m = ref.current?.querySelector(".cm.sub")?.getBoundingClientRect();
    const [a, p] = pts.current;
    if (!m || !a || !p) return false;
    const ex = m.left > a.x ? m.left : m.right;
    const tri = [a, { x: ex, y: m.top - 8 }, { x: ex, y: m.bottom + 8 }];
    const side = (u: typeof a, v: typeof a) =>
      (p.x - v.x) * (u.y - v.y) - (u.x - v.x) * (p.y - v.y);
    const d = [side(tri[0], tri[1]), side(tri[1], tri[2]), side(tri[2], tri[0])];
    return !(d.some((x) => x < 0) && d.some((x) => x > 0));
  };
  const later = (f?: () => void, ms = 0) => {
    clearTimeout(timer.current);
    if (f) timer.current = window.setTimeout(f, ms);
  };
  const hover = (b: HTMLElement, n: number, nest: boolean, on: boolean) => {
    const go = () => {
      b.focus({ preventScroll: true });
      setSub(nest ? { i: n, focus: false } : null);
    };
    if (sub && !on && towardSub()) later(go, 250);
    else if (nest && !on) {
      b.focus({ preventScroll: true });
      setSub(null);
      later(go, 100);
    } else {
      later();
      go();
    }
  };
  // no separator first, last or twice
  const all: (MenuItem | "-")[] = [];
  for (const x of items) if (x && (x !== "-" || (all.length && all.at(-1) !== "-"))) all.push(x);
  if (all.at(-1) === "-") all.pop();
  // find: the rows before the first separator filtered (a head kept while a row under it matches), then the rest
  const cut = find ? (all.indexOf("-") + 1 || all.length + 1) - 1 : 0;
  const found = all
    .slice(0, cut)
    .filter(
      (x): x is MenuItem => x !== "-" && (!!x.heading || matches(q, [x.label, x.keys, x.meta])),
    );
  const rows = found.filter((x, n) => !x.heading || (found[n + 1] && !found[n + 1].heading));
  const list: (MenuItem | "-")[] = [...rows, ...all.slice(cut)];
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || !lv) return;
    const r = m.getBoundingClientRect();
    if (r.right > innerWidth - 4) setLeft(true);
    if (r.bottom > innerHeight - 4) m.style.top = `${innerHeight - 4 - r.bottom}px`;
    if (focusFirst) m.querySelector<HTMLElement>(`[data-lv="${lv}"]`)?.focus();
  }, [lv, focusFirst]);
  const acts = list.filter((x): x is MenuItem => x !== "-" && !x.heading && !x.loading);
  const buttons = () => [
    ...(ref.current?.querySelectorAll<HTMLElement>(`[data-lv="${lv}"]`) ?? []),
  ];
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={title}
      tabIndex={-1}
      className={lv ? `cm sub ${left ? "left" : ""}` : "cm-in"}
      onMouseMove={(e) => {
        pts.current = [
          pts.current[1] ?? { x: e.clientX, y: e.clientY },
          { x: e.clientX, y: e.clientY },
        ];
      }}
      // the pointer reached this submenu: its row's pending switch to another row is dropped
      onMouseEnter={onEnter}
      onKeyDown={(e) => {
        const bs = buttons();
        const i = bs.indexOf(document.activeElement as HTMLElement);
        const go = (j: number) => bs[(j + bs.length) % bs.length]?.focus();
        const it = acts[i] as MenuItem | undefined;
        // in the find field only ↑ ↓ leave it (Esc and Enter are the field's), the rest is typing
        const field = find ? ref.current?.querySelector<HTMLElement>(".cm-sf input") : null;
        if (e.target === field && !/^Arrow(Up|Down)$|^Tab$|^Escape$/.test(e.key)) return;
        // a letter typed on a row goes to the find field
        if (field && e.key.length === 1 && !e.metaKey && !e.ctrlKey) return field.focus();
        if (e.key === "ArrowDown") go(i + 1);
        else if (e.key === "ArrowUp") go(i < 0 ? -1 : i - 1);
        else if (e.key === "Home") go(0);
        else if (e.key === "End") go(-1);
        else if (e.key === "ArrowRight" && (it?.items || it?.seconds) && !it.off)
          setSub({ i: list.indexOf(it), focus: true });
        else if (e.key === "ArrowLeft" && onBack) onBack();
        else if (e.key === "Escape" || e.key === "Tab") closeMenu();
        else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
          // a typed letter: the next item starting with it
          const k = e.key.toLowerCase();
          const labels = acts.map((x) => x.label.toLowerCase());
          const j = [...labels.keys()]
            .map((n) => (i + 1 + n) % labels.length)
            .find((n) => labels[n].startsWith(k));
          if (j === undefined) return;
          go(j);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {title && <span className="hd">{title}</span>}
      {find && (
        <SearchField
          value={q}
          onChange={setQ}
          label={find.label}
          count={rows.filter((x) => !x.heading).length}
          onEnter={() => {
            const x = rows.find((r) => !r.heading && !r.off);
            if (x) pick(x);
          }}
          className="cm-sf"
        />
      )}
      {find && q && !rows.length && <NoMatch what={find.what} onClear={() => setQ("")} />}
      {split(
        rows.length,
        find,
        list.map((x, n) => {
          if (x === "-") return <span key={n} className="sep" role="separator" />;
          if (x.loading)
            return (
              <span key={n} className="mi skl" aria-hidden>
                <span className="ic" />
                <span className="sk h-2.5 flex-1" />
              </span>
            );
          if (x.heading)
            return (
              <span key={n} className="hd pt-0.5">
                {x.label}
              </span>
            );
          const Icon = x.icon;
          const on = sub?.i === n;
          const nest = !!(x.items || x.seconds);
          const why = x.off ? `cm-why-${lv}-${n}` : undefined;
          return (
            <div key={n} className="relative">
              <button
                type="button"
                role={x.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={x.checked}
                aria-disabled={x.off ? true : undefined}
                aria-haspopup={x.items ? "menu" : x.seconds ? "dialog" : undefined}
                aria-expanded={nest ? on : undefined}
                aria-describedby={why}
                tabIndex={-1}
                data-lv={lv}
                className={`mi ${x.danger ? "danger" : ""} ${x.bold ? "font-bold" : ""} ${on ? "on" : ""}`}
                onMouseEnter={(e) => hover(e.currentTarget, n, nest && !x.off, on)}
                onClick={() => {
                  if (x.off) return;
                  if (nest) setSub({ i: n, focus: true });
                  else pick(x);
                }}
              >
                {x.checked ? (
                  <span className="ic tick" aria-hidden>
                    ✓
                  </span>
                ) : Icon ? (
                  <Icon className="ic" aria-hidden />
                ) : (
                  <span className="ic" aria-hidden />
                )}
                <span className="lb">{x.label}</span>
                {x.meta && <span className="meta">{x.meta}</span>}
                {x.keys && <kbd>{x.keys}</kbd>}
                {(x.items || x.seconds?.slider) && <span className="chev">›</span>}
              </button>
              {why && (
                <span id={why} role="tooltip" className="cm-tip">
                  {x.off}
                </span>
              )}
              {on && x.seconds && (
                <SecondsPanel s={x.seconds} focus={sub.focus} onEnter={() => later()} />
              )}
              {on && x.items && (
                <List
                  items={x.items}
                  title={undefined}
                  lv={lv + 1}
                  focusFirst={sub.focus}
                  onEnter={() => later()}
                  onBack={() => {
                    setSub(null);
                    buttons()[acts.indexOf(x)]?.focus();
                  }}
                />
              )}
            </div>
          );
        }),
      )}
    </div>
  );
}

/** find: the first `n` rows in the scrolling list (about 8 rows high), the rest under it. */
const split = (n: number, find: Menu["find"], els: React.ReactNode[]) =>
  find
    ? [
        <div key="find" className="cm-list">
          {els.slice(0, n)}
        </div>,
        ...els.slice(n),
      ]
    : els;

const dbWord = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v)} dB`;

/** Level as one row (Menus 1.8): "Level −3 dB ›" opens a slider from −60 to +12 dB with Reset; the Assistant presses
 * its id with a value. */
export const levelItem = (
  id: string,
  db: number,
  onSet: (v: number) => void,
  off?: string,
): MenuItem => ({
  id,
  label: "Level",
  icon: Volume2,
  meta: dbWord(db),
  off,
  seconds: {
    title: "Level",
    value: db,
    min: -60,
    max: 12,
    picks: [],
    unit: "dB",
    note: "",
    onSet,
    slider: { reset: 0 },
  },
});

/** A Seconds item's popover: the length (Enter sets it), the quick picks, the limits. */
function SecondsPanel({ s, focus, onEnter }: { s: Seconds; focus: boolean; onEnter: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [v, setV] = useState(String(+s.value.toFixed(2)));
  const [left, setLeft] = useState(false);
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.right > innerWidth - 4) setLeft(true);
    if (focus) ref.current?.querySelector("input")?.focus();
  }, [focus]);
  const unit = s.unit ?? "s";
  const set = (x: number) => {
    if (!Number.isFinite(x)) return;
    closeMenu();
    s.onSet(Math.max(s.min ?? 0, Math.min(s.max, x)));
  };
  if (s.slider) {
    const min = s.min ?? 0;
    const n = Number(v);
    const commit = () => set(n);
    return (
      <div
        ref={ref}
        role="dialog"
        aria-label={s.title}
        className={`cm sub secs ${left ? "left" : ""}`}
        onMouseEnter={onEnter}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="secs-row">
          <b>{s.title}</b>
          <span className="secs-val">{unit === "dB" ? dbWord(n) : `${n} ${unit}`}</span>
        </div>
        <input
          type="range"
          className="secs-sl"
          min={min}
          max={s.max}
          step={1}
          value={n}
          aria-label={`${s.title} (${unit})`}
          onChange={(e) => setV(e.target.value)}
          onPointerUp={commit}
          onKeyUp={(e) => {
            if (/^(Arrow|Page|Home|End|Enter)/.test(e.key)) commit();
            if (e.key === "Escape") closeMenu();
          }}
        />
        <div className="secs-row">
          <span className="secs-m">{unit === "dB" ? dbWord(min).replace(" dB", "") : min}</span>
          <button type="button" className="chip h-7" onClick={() => set(s.slider!.reset)}>
            Reset
          </button>
          <span className="secs-m">{s.max > 0 && unit === "dB" ? `+${s.max}` : s.max}</span>
        </div>
      </div>
    );
  }
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={s.title}
      className={`cm sub secs ${left ? "left" : ""}`}
      onMouseEnter={onEnter}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <span className="hd">{s.title}</span>
      <label className="secs-in">
        <input
          type="number"
          inputMode="decimal"
          min={s.min ?? 0}
          max={s.max}
          step={unit === "s" ? 0.1 : 1}
          value={v}
          aria-label={`${s.title} (${unit})`}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") set(parseFloat(v));
            if (e.key === "Escape") closeMenu();
          }}
        />
        <span>{unit}</span>
      </label>
      <div className="secs-picks">
        {s.picks.map((p) => (
          <button
            key={p}
            type="button"
            className={`chip ${p === s.value ? "on" : ""}`}
            onClick={() => set(p)}
          >
            {unit === "dB" ? dbWord(p) : `${p} s`}
          </button>
        ))}
      </div>
      <p className="secs-note">{s.note}</p>
    </div>
  );
}

// ------------------------------------------------------------------ text fields (frame 6) and the rest of the page

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;
const TEXT_INPUTS = new Set(["text", "search", "email", "url", "tel", "password", "number", ""]);

/** The text field the event is in, or null. */
function fieldOf(t: Element | null): Field | null {
  const f = t?.closest<HTMLElement>("input, textarea, [contenteditable]");
  if (!f) return null;
  if (f instanceof HTMLInputElement)
    return TEXT_INPUTS.has(f.getAttribute("type") ?? "") ? f : null;
  if (f instanceof HTMLTextAreaElement) return f;
  return f.isContentEditable ? f : null;
}
const isInput = (f: Field): f is HTMLInputElement | HTMLTextAreaElement =>
  f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement;
const readOnly = (f: Field) => (isInput(f) ? f.readOnly || f.disabled : !f.isContentEditable);
function selected(f: Field): string {
  if (isInput(f)) {
    try {
      const [a, b] = [f.selectionStart, f.selectionEnd];
      if (a !== null && b !== null) return f.value.slice(a, b);
    } catch {
      /* a number input has no selection range */
    }
  }
  return getSelection()?.toString() ?? "";
}
const exec = (cmd: string, value?: string) => {
  try {
    return !!document.execCommand?.(cmd, false, value);
  } catch {
    return false;
  }
};
/** Types `text` over the selection, as typing would: the field's undo takes it back. */
export function insertText(f: Field, text: string) {
  f.focus();
  if (exec("insertText", text) || !isInput(f)) return;
  const [a, b] = [f.selectionStart ?? f.value.length, f.selectionEnd ?? f.value.length];
  f.setRangeText(text, a, b, "end");
  f.dispatchEvent(new Event("input", { bubbles: true }));
}

// the browser blocked reading the clipboard (its permission, or a Paste refused): Paste greys with the reason
let pasteBlocked = false;
const BLOCKED = `Paste with ${mod("V")}: the browser blocked the clipboard`;
const NO_TEXT = "Select some text first";
const READ_ONLY = "This field is read-only";
const HIDDEN = "Hidden text can't be copied";

async function paste(f: Field) {
  try {
    const s = await navigator.clipboard.readText();
    insertText(f, s);
  } catch {
    pasteBlocked = true;
  }
}
function copy(text: string, f: Field | null, cut = false) {
  f?.focus();
  if (exec(cut ? "cut" : "copy")) return;
  void navigator.clipboard?.writeText(text).then(() => cut && exec("delete"));
}

/** The text field's items: Cut, Copy, Paste, Select all, and Insert @… in a prompt that takes @ mentions. */
export function textItems(f: Field): Item[] {
  const ro = readOnly(f);
  const sel = selected(f);
  const mentions = !ro && !!f.closest("[data-mentions]");
  // a password or key field: never onto the clipboard, as the browser's own menu has it
  const hidden = f instanceof HTMLInputElement && f.type === "password" ? HIDDEN : undefined;
  return [
    {
      label: "Cut",
      icon: Scissors,
      keys: mod("X"),
      off: ro ? READ_ONLY : (hidden ?? (!sel ? NO_TEXT : undefined)),
      onPick: () => copy(sel, f, true),
    },
    {
      label: "Copy",
      icon: Copy,
      keys: mod("C"),
      off: hidden ?? (!sel ? NO_TEXT : undefined),
      onPick: () => copy(sel, f),
    },
    {
      label: "Paste",
      icon: ClipboardPaste,
      keys: mod("V"),
      off: ro ? READ_ONLY : pasteBlocked ? BLOCKED : undefined,
      onPick: () => void paste(f),
    },
    {
      label: "Select all",
      icon: TextSelect,
      keys: mod("A"),
      onPick: () => {
        f.focus();
        if (isInput(f)) f.select();
        else exec("selectAll");
      },
    },
    mentions && "-",
    mentions && { label: "Insert @…", icon: AtSign, keys: "@", onPick: () => insertText(f, "@") },
  ];
}

let spelling: { h: MenuHandle; menu: Menu } | null = null;

/** The spelling items first (up to three suggestions, Add to dictionary), then the field's. */
export function spellItems(word: string, suggestions: string[]): Item[] {
  const d = desktop();
  if (!word || !d) return [];
  return [
    ...suggestions
      .slice(0, 3)
      .map((s) => ({ label: s, bold: true, onPick: () => d.replaceMisspelling?.(s) })),
    { label: "Add to dictionary", icon: BookPlus, onPick: () => d.addToDictionary?.(word) },
    "-",
  ];
}

function onContextMenu(e: MouseEvent) {
  // Shift: the browser's own menu; a place's own menu cancelled it already
  if (e.shiftKey || e.defaultPrevented) return;
  const t = e.target instanceof Element ? e.target : null;
  const f = fieldOf(t);
  if (f) {
    const menu = { items: textItems(f) };
    const d = desktop();
    const h = openMenu(e, menu, !!d);
    if (d && h) spelling = { h, menu };
    return;
  }
  // selected text elsewhere (a chat message): Copy; else nothing (empty space, a heading)
  const sel = getSelection();
  const text = sel?.toString() ?? "";
  if (text.trim() && t && sel?.containsNode(t, true))
    return void openMenu(e, {
      items: [{ label: "Copy", icon: Copy, keys: mod("C"), onPick: () => copy(text, null) }],
    });
  e.preventDefault();
}

/** The menu key or ⇧F10: the focused element's menu, at its bottom-left corner. */
function onKey(e: KeyboardEvent) {
  if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
  const el = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  if (open?.el.contains(el)) return;
  e.preventDefault();
  // ponytail: a field's corner, not its caret (a textarea has no caret rectangle without a mirror element)
  const r = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: r.left,
      clientY: r.bottom,
      button: 0,
    }),
  );
}

let installed = false;
/** Once per page (the root layout): text fields' menus, nothing on empty space, the keyboard, the Mac app's spelling. */
export function installMenus() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // after every element's handler, so a place's own menu goes first
  addEventListener("contextmenu", onContextMenu);
  addEventListener("keydown", onKey, true);
  desktop()?.onSpelling?.(({ word, suggestions }) => {
    const s = spelling;
    spelling = null;
    if (s && word)
      s.h.update({ ...s.menu, items: [...spellItems(word, suggestions), ...s.menu.items] });
  });
  navigator.permissions
    ?.query({ name: "clipboard-read" as PermissionName })
    .then((p) => {
      pasteBlocked = p.state === "denied";
      p.onchange = () => (pasteBlocked = p.state === "denied");
    })
    .catch(() => undefined);
}

/** The root layout's: installs the menus once mounted. */
export function ContextMenus() {
  useLayoutEffect(installMenus, []);
  return null;
}
