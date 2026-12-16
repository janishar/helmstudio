"use client";
// The Timeline's tool row (docs/mock/TimelineTools.dc.html, option B; plan 23 §27.10): the segmented tool picker
// (icon, short name, key; a radio group with one tab stop, arrows move inside), the snap and hover-scrub toggles, the
// zoom field with −, + and Fit on the right, and the ? button; the shortcut sheet (the board's dialog); Slip's source
// window (the shared state "Slip with the source window").
import { useEffect, useRef } from "react";
import { ChevronDown, Clapperboard, Mic, Plus, Scissors, SlidersHorizontal } from "lucide-react";
import { ShortcutsSheet, type ShortcutGroup } from "@/components/shortcuts";
import { mod, openMenu, type Item, type MenuItem } from "@/components/context-menu";
import { ItemButton } from "@/components/item-button";
import { TOOLS, wheelZoom, type Tool } from "@/lib/timeline-tools";
import { timecode } from "@/lib/timeline";

const Svg = ({ size = 16, children }: { size?: number; children: React.ReactNode }) => (
  <svg
    aria-hidden
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </svg>
);

/** The board's tool icons. */
export const ICONS: Record<Tool, React.ReactNode> = {
  select: <path d="M6 3l12 8-5.5 1.5L10 18z" />,
  trim: <path d="M9 4H6v16h3M15 4h3v16h-3" />,
  blade: (
    <>
      <path d="M8 3h8l-4 4z" />
      <path d="M12 9v12" strokeDasharray="2 2" />
    </>
  ),
  range: (
    <>
      <path d="M4 6v12M20 6v12M4 12h16" />
      <path d="m8 9-3 3 3 3M16 9l3 3-3 3" />
    </>
  ),
  overwrite: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <path d="M2 12h3M19 12h3M12 2v3M12 19v3" />
    </>
  ),
};
export const ToolIcon = ({ tool, size }: { tool: Tool; size?: number }) => (
  <Svg size={size}>{ICONS[tool]}</Svg>
);
export const MagnetIcon = ({ size }: { size?: number }) => (
  <Svg size={size}>
    <path d="M6 4v8a6 6 0 0 0 12 0V4" />
    <path d="M6 8h4M14 8h4" />
  </Svg>
);

type RowProps = {
  tool: Tool;
  onTool: (t: Tool) => void;
  snap: boolean;
  onSnap: () => void;
  scrub: boolean;
  onScrub: () => void;
  /** the zoom field's text ("22 s", "Fit · 3:45") */
  zoom: string;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFit: () => void;
  /** the view is fitted (Fit ticked) */
  fitted?: boolean;
  onSheet: () => void;
  /** the side panel on the right (alpha.5 item 11, docs/mock/Timeline.dc.html "Side panel toggle frames") */
  panel?: boolean;
  onPanel?: () => void;
  /** plan 62 S7: Split at playhead (S) moves into the row; why it is greyed */
  onSplit?: () => void;
  splitOff?: string;
  /** plan 62 S6: Add ›: a new shot or a new line at the playhead */
  onShot?: () => void;
  onLine?: () => void;
};

/** The tool row as items (plan 46 phase 4): one builder for its buttons and the Assistant's `toolbar`, so a button,
 * its key and the Assistant's press are one item: the tools, Snapping, Hover scrub, the side panel, zoom and the
 * shortcut sheet. */
export function toolItems(p: RowProps): MenuItem[] {
  const items: Item[] = [
    ...TOOLS.map((x) => ({
      id: `tool.${x.id}`,
      label: x.name,
      keys: x.key,
      checked: p.tool === x.id,
      onPick: () => p.onTool(x.id),
    })),
    p.onSplit && {
      id: "tool.split",
      label: "Split at playhead",
      keys: "S",
      off: p.splitOff,
      onPick: p.onSplit,
    },
    p.onShot &&
      p.onLine && {
        id: "tool.add",
        label: "Add",
        items: [
          { id: "tool.add.shot", label: "Shot", icon: Clapperboard, onPick: p.onShot },
          { id: "tool.add.line", label: "Line", icon: Mic, onPick: p.onLine },
        ],
      },
    { id: "tool.snapping", label: "Snapping", keys: "N", checked: p.snap, onPick: p.onSnap },
    {
      id: "tool.hover_scrub",
      label: "Hover scrub",
      keys: "⇧S",
      checked: p.scrub,
      onPick: p.onScrub,
    },
    ...(p.onPanel
      ? [{ id: "tool.panel", label: "Side panel", checked: !!p.panel, onPick: p.onPanel }]
      : []),
    ...zoomItems(p),
    { id: "tool.shortcuts", label: "Shortcuts", keys: "?", onPick: p.onSheet },
  ];
  return items.filter((x): x is MenuItem => !!x && x !== "-");
}

/** The zoom's items (plan 23 §27.4): Zoom out (⌘−), Zoom in (⌘=), Fit (⇧Z). The Timeline's tool row and the
 * Mixer's player bar (alpha.13: "zoom option like the timeline") share them, their keys and their Assistant ids. */
export const zoomItems = (p: {
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFit: () => void;
  fitted?: boolean;
}): MenuItem[] => [
  { id: "zoom.out", label: "Zoom out", keys: mod("−"), onPick: p.onZoomOut },
  { id: "zoom.in", label: "Zoom in", keys: mod("="), onPick: p.onZoomIn },
  { id: "zoom.fit", label: "Fit", keys: "⇧Z", checked: p.fitted, onPick: p.onFit },
];

/** The zoom group: −, the span in view ("22 s", "Fit · 3:45"; the stage player's "×8"), + and Fit (when among
 * `items`), drawn from `items`' zoom ones. */
export function ZoomGroup({ items, text }: { items: MenuItem[]; text: string }) {
  const it = (id: string) => items.find((x) => x.id === id)!;
  return (
    <div role="group" aria-label="Zoom" className="tl-zf">
      <ItemButton
        item={it("zoom.out")}
        iconOnly
        glyph={
          <Svg>
            <path d="M5 12h14" />
          </Svg>
        }
      />
      <span className="tl-zv" aria-live="polite">
        {text}
      </span>
      <ItemButton
        item={it("zoom.in")}
        iconOnly
        glyph={
          <Svg>
            <path d="M5 12h14M12 5v14" />
          </Svg>
        }
      />
      {items.some((x) => x.id === "zoom.fit") && (
        <ItemButton
          item={it("zoom.fit")}
          iconOnly
          toggle="none"
          name="Zoom to fit"
          className="fit"
          glyph={
            <Svg size={14}>
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            </Svg>
          }
          after={<span>Fit</span>}
        />
      )}
    </div>
  );
}

/** ⌘ / Ctrl / ⌥ + wheel and a pinch (a wheel with ctrlKey; Safari's gesture events) on `ref` zoom at the pointer:
 * `onZoom` gets the zoom's factor and the pointer's x from the element's left edge. React's wheel listener is
 * passive, so this one is the element's own. */
export function useWheelZoom(
  ref: React.RefObject<HTMLElement | null>,
  onZoom: (factor: number, x: number) => void,
) {
  const cb = useRef(onZoom);
  useEffect(() => {
    cb.current = onZoom;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const x = (clientX: number) => clientX - el.getBoundingClientRect().left;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && !e.altKey) return;
      e.preventDefault();
      cb.current(wheelZoom(e.deltaY, e.deltaMode), x(e.clientX));
    };
    let scale = 1;
    const gesture = (e: Event) => {
      const ge = e as Event & { scale: number; clientX: number };
      e.preventDefault();
      if (e.type === "gesturestart") scale = 1;
      else cb.current(ge.scale / scale, x(ge.clientX));
      scale = ge.scale;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", gesture);
    el.addEventListener("gesturechange", gesture);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", gesture);
      el.removeEventListener("gesturechange", gesture);
    };
  }, [ref]);
}

export function ToolRow(p: RowProps) {
  const items = toolItems(p);
  const it = (id: string) => items.find((x) => x.id === id)!;
  const group = useRef<HTMLDivElement>(null);
  const arrow = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation(); // the Timeline's own arrows step the playhead
    const i = TOOLS.findIndex((t) => t.id === p.tool);
    const next = TOOLS[(i + step + TOOLS.length) % TOOLS.length].id;
    p.onTool(next);
    group.current?.querySelector<HTMLElement>(`[data-tool="${next}"]`)?.focus();
  };
  return (
    <div className="tl-bar">
      <div ref={group} role="radiogroup" aria-label="Tool" className="tl-seg" onKeyDown={arrow}>
        {TOOLS.map((t) => (
          <ItemButton
            key={t.id}
            item={{ ...it(`tool.${t.id}`), keys: undefined }}
            iconOnly
            toggle="radio"
            data-tool={t.id}
            aria-keyshortcuts={t.key}
            title={`${t.name} (${t.key})`}
            className="tl-tb"
            glyph={<ToolIcon tool={t.id} />}
            after={
              <>
                <span>{t.name}</span>
                <kbd>{t.key}</kbd>
              </>
            }
          />
        ))}
      </div>
      {p.onSplit && (
        <ItemButton
          item={it("tool.split")}
          iconOnly
          toggle="none"
          className="tl-tg"
          glyph={<Scissors size={16} strokeWidth={1.75} aria-hidden />}
        />
      )}
      <span className="tl-sep" />
      <ItemButton item={it("tool.snapping")} iconOnly className="tl-tg" glyph={<MagnetIcon />} />
      <ItemButton
        item={it("tool.hover_scrub")}
        iconOnly
        className="tl-tg"
        glyph={
          <Svg>
            <path d="M12 3v18" />
            <path d="M3 12c3-4 6-6 9-6s6 2 9 6c-3 4-6 6-9 6s-6-2-9-6z" opacity=".55" />
          </Svg>
        }
      />
      {p.onPanel && (
        // Create's sliders button (its icon and pressed look), right after the two toggles
        <ItemButton
          item={it("tool.panel")}
          iconOnly
          toggle="expanded"
          aria-controls="timeline-side"
          className="chip bevel grid w-9 place-items-center rounded-field bg-s4 px-0 aria-expanded:bg-s5 aria-expanded:shadow-[inset_0_0_0_1px_var(--a2)]"
          glyph={<SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />}
        />
      )}
      <span className="grow" />
      {p.onShot && p.onLine && (
        <button
          type="button"
          className="chip h-chip-sm"
          data-item="tool.add"
          aria-haspopup="menu"
          onClick={(e) => openMenu(e, { title: "Add", items: it("tool.add").items! })}
        >
          <Plus size={14} aria-hidden />
          Add
          <ChevronDown size={14} aria-hidden />
        </button>
      )}
      <ZoomGroup items={items} text={p.zoom} />
      <ItemButton
        item={it("tool.shortcuts")}
        iconOnly
        name="Keyboard shortcuts"
        aria-haspopup="dialog"
        className="tl-tg"
        glyph="?"
      />
    </div>
  );
}

/** The shortcut sheet's groups (plan 62 TD11: Play, Edit, Mark, Tools, Sequence; View holds the zoom keys). Tools
 * comes first here: sheetOf lists it from the tool row's items; the sheet shows it fourth. */
export const SHEET: [string, [string, string][]][] = [
  [
    "Tools",
    [
      ["A", "Select"],
      ["T", "Trim · roll · slip (⌥ slide)"],
      ["B", "Blade"],
      ["R", "Range"],
      ["P", "Overwrite"],
      ["Esc", "Back to Select"],
    ],
  ],
  [
    "Play",
    [
      ["Space", "Play"],
      ["← →", "Step (⇧ 1 s)"],
      ["J K L", "Back · stop · forward"],
      ["↑ ↓", "Cut"],
      ["Home End", "Start · end"],
    ],
  ],
  [
    "Edit",
    [
      ["S", "Split"],
      ["⌘B", "Blade"],
      ["⇧⌘B", "Blade all tracks"],
      ["[ ]", "Trim"],
      ["⌥[ ⌥]", "Trim to playhead"],
      ["⌥, ⌥.", "Roll"],
      [", .", "Slip"],
      ["⇧, ⇧.", "Slide"],
      ["⌥← ⌥→", "Move"],
      ["⌫", "Delete"],
      ["⇧⌫", "Lift"],
      ["⇧E", "Turn off · on"],
    ],
  ],
  [
    "Mark",
    [
      ["I", "In"],
      ["O", "Out"],
      ["X", "Clip"],
      ["⌥X", "Clear range"],
      ["M", "Marker"],
    ],
  ],
  [
    "View",
    [
      ["⌘= ⌘−", "Zoom"],
      ["⇧Z", "Fit"],
      ["⌃ wheel", "Zoom at pointer"],
    ],
  ],
  [
    "Sequence",
    [
      ["⌘Z", "Undo"],
      ["⇧⌘Z", "Redo"],
      ["?", "Shortcuts"],
    ],
  ],
];

/** The sheet's order on screen (TD11). */
const ORDER = ["Play", "Edit", "Mark", "Tools", "View", "Sequence"];

/** The shortcut sheet (? or the ? button, TD11): the shared sheet (RedesignDialogs 4.7), Mac or Windows keys. */
export function ShortcutSheet({
  open,
  onClose,
  tools,
}: {
  open: boolean;
  onClose: () => void;
  /** plan 46 phase 4: the tool row's items (the Assistant's `toolbar`): the Tools group is listed from them */
  tools?: Item[];
}) {
  return <ShortcutsSheet open={open} onClose={onClose} groups={timelineGroups(tools)} />;
}

/** The Timeline's groups in the sheet's order (TD11), each key as the shared sheet's caps. */
export function timelineGroups(tools?: Item[]): ShortcutGroup[] {
  const shown = [...(tools ? sheetOf(tools) : SHEET)].sort(
    (a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]),
  );
  return shown.map(([h, rows]) => [h, rows.map(([k, d]) => [d, keysOf(k)])]);
}

/** The sheet with its Tools group listed from the tool row's items (their keys, the board's words for a key it
 * names), the other groups as they are; an item key no group names joins Tools. */
export function sheetOf(tools: Item[]): [string, [string, string][]][] {
  const words = new Map(SHEET.flatMap(([, rows]) => rows));
  // each key of a combined row ("⌘= ⌘−") is listed; Ctrl+ off a Mac is the same key as ⌘
  const canon = (k: string) => k.replace(/Ctrl\+/g, "⌘");
  const listed = new Set(
    SHEET.slice(1).flatMap(([, rows]) => rows.flatMap(([k]) => k.split(" ").map(canon))),
  );
  const rows: [string, string][] = tools.flatMap((i) =>
    i && i !== "-" && i.keys && !listed.has(canon(i.keys))
      ? [[i.keys, words.get(i.keys) ?? i.label] as [string, string]]
      : [],
  );
  const own = new Set(rows.map(([k]) => k));
  const rest = SHEET[0][1].filter(([k]) => !own.has(k)); // Esc: back to Select, no button
  return [["Tools", [...rows, ...rest]], ...SHEET.slice(1)];
}

const MODS: Record<string, string> = {
  "⌘": "Mod",
  "⇧": "Shift",
  "⌥": "Option",
  "⌫": "Delete",
  "⌃": "Control",
};
/** "⇧⌘Z" → Shift Mod Z, "⌥[ ⌥]" → Option [ Option ], "Ctrl+B" → Mod B; a word ("Space", "Esc") stays whole. */
export const keysOf = (k: string): string[] =>
  k
    .replace(/Ctrl\+/g, "⌘")
    .replace(/Shift\+/g, "⇧")
    .replace(/Alt\+/g, "⌥")
    .split(" ")
    .flatMap((w) =>
      w === "Esc" ? ["Escape"] : /^[A-Za-z]{2,}$/.test(w) ? [w] : [...w].map((c) => MODS[c] ?? c),
    );

/** Slip's source window: the new in and out frames side by side and the part of the take used (board "Slip"). */
export function SlipSource({
  url,
  clip,
  take,
  delta,
}: {
  url?: string;
  clip: { in: number; out: number };
  /** the take's length (s) */
  take: number;
  /** the slip so far ("+12 f") */
  delta: string;
}) {
  const frame = (t: number, label: string) => (
    <span className="tl-pv">
      {url ? (
        <video
          aria-hidden
          muted
          preload="auto"
          src={`${url}#t=${t.toFixed(3)}`}
          className="size-full object-cover"
        />
      ) : (
        label
      )}
    </span>
  );
  return (
    <div className="tl-src" role="group" aria-label="Source of the clip">
      <div className="flex flex-col items-center gap-1">
        {frame(clip.in, "In frame")}
        <span className="mono text-[12px] text-t2">In {timecode(clip.in)}</span>
      </div>
      <div className="flex flex-1 flex-col items-center gap-1">
        <span className="mono text-[11px] text-t2">take {take.toFixed(1)} s</span>
        <div className="tl-take">
          <span
            className="tl-used"
            style={{
              left: `${(100 * clip.in) / take}%`,
              width: `${(100 * (clip.out - clip.in)) / take}%`,
            }}
          />
        </div>
        <span className="mono text-[11px] text-t2">{delta}</span>
      </div>
      <div className="flex flex-col items-center gap-1">
        {frame(clip.out, "Out frame")}
        <span className="mono text-[12px] text-t2">Out {timecode(clip.out)}</span>
      </div>
    </div>
  );
}
