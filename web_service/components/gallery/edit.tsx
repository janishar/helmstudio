"use client";
// Edit (docs/mock/TakeActions.dc.html Edit an image take, Edit a video take, Edit an audio take, Saved as new;
// alpha.2 item 11; plan 62 P3, RedesignTakeDialogs G8–G10: Edit takes the main column, the tools and changes at the side; contracts/README.md, Plugins: takes, The Gallery's Edit): the Media tools plugin's edits of the
// selected take. Save as new runs its tool for you (POST /v1/studio/plugins/media-tools/tools/{tool}); every edit is a
// new take, the original stays. Edit shows only while the plugin is on and running.
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import { GalleryPicker } from "@/components/gallery/picker";
import { shortName } from "@/lib/takes";
import { api, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { Range } from "@/components/range";
import { PageHeader, Toast } from "@/components/kit";

type Take = S<"Take">;
type Input = Record<string, unknown>;

export const MEDIA_TOOLS = "media-tools";
const TOOL = { image: "edit_image", video: "edit_video", audio: "edit_audio" } as const;

/** Media tools' tools while the plugin is on and running, else null (Edit hidden). */
export function useMediaTools(): string[] | null {
  const [tools, setTools] = useState<string[] | null>(null);
  useEffect(() => {
    let stop = false;
    api
      .GET("/v1/studio/plugins/{plugin}", { params: { path: { plugin: MEDIA_TOOLS } } })
      .then(({ data }) => !stop && setTools(data?.running ? data.tools : null))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);
  return tools;
}

/** Whether the take's kind has its edit tool. */
export const canEdit = (tools: string[] | null, t: Take) => !!tools?.includes(TOOL[t.kind]);

/** Save as new: the tool run for the signed-in user; the new take. */
export async function saveAsNew(tool: string, input: Input): Promise<Take> {
  const done = await ok(
    api.POST("/v1/studio/plugins/{plugin}/tools/{tool}", {
      params: { path: { plugin: MEDIA_TOOLS, tool } },
      body: { input },
    }),
  );
  if (!done.take_ids[0]) throw new Error("it made no take");
  return ok(
    api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: done.take_ids[0] } } }),
  );
}

/** 0:00.90 (`d` decimals of the seconds). */
export const clock = (s: number, d = 2) =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(d).padStart(d + 3, "0")}`;
const r2 = (s: number) => Math.round(s * 100) / 100;

/** One tool row of Edit's side (TakeDialogs G8, G9): its name, its value, and its controls while open. */
type Tool = { name: string; value: string; body?: React.ReactNode; off?: string };
/** One change in the list (G8): its words and × to undo it. */
type Change = [string, () => void];

/** Edit takes the main column (TakeDialogs G8–G10): the header (back, the take's name, the open tool's controls), the
 * stage; the side lists the tools (one open), the changes with ×, and the footer (Couldn't save · why, Cancel, Save as
 * new). Each kind's editor fills it. */
function EditLayout({
  take: t,
  head,
  stage,
  tools,
  open,
  onOpen,
  changes,
  call,
  saving,
  error,
  onCancel,
  onSave,
}: {
  take: Take;
  head?: React.ReactNode;
  stage: React.ReactNode;
  tools: Tool[];
  open: string;
  onOpen: (name: string) => void;
  changes: Change[];
  call: [string, Input] | null;
} & Shared) {
  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3 px-5 pt-1 pb-6">
        <PageHeader
          title={
            <span className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                aria-label="Back"
                onClick={onCancel}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-s3 text-t1 hover:bg-s4"
              >
                <ArrowLeft size={16} aria-hidden />
              </button>
              <span className="truncate">{shortName(t.title)}</span>
            </span>
          }
        >
          {head}
        </PageHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3">{stage}</div>
      </main>
      <aside
        aria-label="Selected take"
        className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-4 px-[18px] pt-4 pb-4 md:ml-0"
      >
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="m-0 font-display text-title">Edit</h2>
          <span className="mono truncate text-meta text-t2">{shortName(t.title)}</span>
        </div>
        <div role="group" aria-label="Edit" className="flex flex-col gap-0.5">
          {tools.map((x) => (
            <div key={x.name} className="flex flex-col">
              <button
                type="button"
                aria-expanded={open === x.name}
                aria-label={x.name}
                disabled={!!x.off}
                title={x.off}
                onClick={() => onOpen(open === x.name ? "" : x.name)}
                className="flex h-10 items-center gap-2 rounded-field bg-transparent px-3 text-left text-ui aria-expanded:bg-s3 hover:bg-s2 disabled:opacity-50"
              >
                {x.name}
                <span
                  className="mono ml-auto truncate text-meta text-t2"
                  aria-label={`${x.name} value`}
                >
                  {x.value}
                </span>
              </button>
              {open === x.name && x.body && (
                <div className="flex flex-wrap items-center gap-1.5 px-3 pt-1.5 pb-2.5">
                  {x.body}
                </div>
              )}
            </div>
          ))}
        </div>
        {changes.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className="heading m-0">Changes</h3>
            <ul aria-label="Changes" className="m-0 flex list-none flex-col gap-1 p-0">
              {changes.map(([words, clear]) => (
                <li
                  key={words}
                  className="flex h-8 items-center gap-2 rounded-lg bg-s2 pr-1 pl-2.5 text-ui"
                >
                  <span className="min-w-0 flex-1 truncate">{words}</span>
                  <button
                    type="button"
                    aria-label={`Undo ${words}`}
                    onClick={clear}
                    className="grid size-6 place-items-center rounded-md hover:bg-s4"
                  >
                    <X size={12} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <span className="grow" />
        <div className="mfoot mx-[-18px] mb-[-16px]">
          {error && (
            <span role="alert" className="mfoot-st truncate text-bad">
              Couldn&apos;t save · {error}
            </span>
          )}
          <span className="grow" />
          <button type="button" className="ghost h-key" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="key"
            disabled={!call || saving}
            onClick={() => call && onSave(...call)}
          >
            Save as new
          </button>
        </div>
      </aside>
    </>
  );
}

type Shared = {
  saving: boolean;
  /** why the last Save as new failed, else "" */
  error: string;
  onCancel: () => void;
  /** runs the tool (the Gallery shows Saving…, then the new take or Couldn't save) */
  onSave: (tool: string, input: Input) => void;
};

/** Edit of a take (TakeDialogs G8–G10): its kind's editor in the main column and the side. */
export function EditPanel({ take: t, ...rest }: { take: Take } & Shared) {
  return t.kind === "image" ? (
    <ImageEdit take={t} {...rest} />
  ) : t.kind === "video" ? (
    <VideoEdit take={t} {...rest} />
  ) : (
    <AudioEdit take={t} {...rest} />
  );
}

function Num({
  label,
  value,
  onChange,
  max,
  min = 1,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  max: number;
  min?: number;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      placeholder={label}
      min={min}
      max={max}
      value={value ?? ""}
      onChange={(e) => {
        const v = e.target.valueAsNumber;
        onChange(Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : null);
      }}
      className="in mono h-8 w-24"
    />
  );
}

/** A choice of chips (a tool's body). */
function Picks<T>({
  list,
  value,
  onPick,
}: {
  list: readonly (readonly [T, string])[];
  value: T;
  onPick: (v: T) => void;
}) {
  return (
    <>
      {list.map(([v, name]) => (
        <button
          key={name}
          type="button"
          aria-pressed={value === v}
          className="chip h-chip-sm"
          onClick={() => onPick(v)}
        >
          {name}
        </button>
      ))}
    </>
  );
}

// --- image

type Box = { x: number; y: number; width: number; height: number };
const RATIOS = [
  ["Free", 0],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["1:1", 1],
  ["4:3", 4 / 3],
] as const;
const FORMATS = [
  [null, "As it is"],
  ["png", "PNG"],
  ["jpeg", "JPEG"],
  ["webp", "WebP"],
] as const;

/** The largest box of `ratio` (0: the whole picture) centred on a w × h picture. */
export function fitBox(w: number, h: number, ratio: number): Box {
  if (!ratio) return { x: 0, y: 0, width: w, height: h };
  const width = Math.min(w, Math.round(h * ratio));
  const height = Math.min(h, Math.round(width / ratio));
  return { x: Math.round((w - width) / 2), y: Math.round((h - height) / 2), width, height };
}

/** The box dragged from a to b on a w × h picture, of `ratio` (0: free), inside the picture. */
export function dragBox(
  a: [number, number],
  b: [number, number],
  w: number,
  h: number,
  ratio: number,
): Box {
  const sx = b[0] >= a[0] ? 1 : -1;
  const sy = b[1] >= a[1] ? 1 : -1;
  const roomX = sx > 0 ? w - a[0] : a[0];
  const roomY = sy > 0 ? h - a[1] : a[1];
  let bw = Math.min(Math.abs(b[0] - a[0]), roomX);
  let bh = Math.min(Math.abs(b[1] - a[1]), roomY);
  if (ratio) {
    bw = Math.min(Math.max(bw, bh * ratio), roomX, roomY * ratio);
    bh = bw / ratio;
  }
  bw = Math.max(1, Math.round(bw));
  bh = Math.max(1, Math.round(bh));
  return {
    x: Math.round(sx > 0 ? a[0] : a[0] - bw),
    y: Math.round(sy > 0 ? a[1] : a[1] - bh),
    width: bw,
    height: bh,
  };
}

/** Where a handle sits on the box (G8): 0 its left or top edge, 50 the middle, 100 its right or bottom; [50, 50] is
 * the box itself (a move). */
export type Handle = [0 | 50 | 100, 0 | 50 | 100];

/** The box `b` with handle `hd` dragged by (dx, dy) on a w × h picture, of `ratio` (0: free), inside the picture: a
 * corner or edge moves that side (the other side stays; a ratio keeps its shape, an edge growing both ways from the
 * middle), the box itself moves whole. */
export function editBox(
  b: Box,
  hd: Handle,
  dx: number,
  dy: number,
  w: number,
  h: number,
  ratio: number,
): Box {
  const [hx, hy] = hd;
  if (hx === 50 && hy === 50)
    return {
      ...b,
      x: Math.round(Math.min(w - b.width, Math.max(0, b.x + dx))),
      y: Math.round(Math.min(h - b.height, Math.max(0, b.y + dy))),
    };
  let [l, r, t, u] = [b.x, b.x + b.width, b.y, b.y + b.height];
  if (hx === 0) l = Math.min(r - 1, Math.max(0, l + dx));
  if (hx === 100) r = Math.max(l + 1, Math.min(w, r + dx));
  if (hy === 0) t = Math.min(u - 1, Math.max(0, t + dy));
  if (hy === 100) u = Math.max(t + 1, Math.min(h, u + dy));
  let [bw, bh] = [r - l, u - t];
  if (ratio) {
    if (hx === 50) bw = bh * ratio;
    else bh = bw / ratio;
    // the side that stays (a middle handle: the centre) and the room from it
    const ax = hx === 0 ? r : hx === 100 ? l : b.x + b.width / 2;
    const ay = hy === 0 ? u : hy === 100 ? t : b.y + b.height / 2;
    const roomX = hx === 0 ? ax : hx === 100 ? w - ax : 2 * Math.min(ax, w - ax);
    const roomY = hy === 0 ? ay : hy === 100 ? h - ay : 2 * Math.min(ay, h - ay);
    const k = Math.min(1, roomX / bw, roomY / bh);
    [bw, bh] = [bw * k, bh * k];
    l = hx === 0 ? ax - bw : hx === 100 ? ax : ax - bw / 2;
    t = hy === 0 ? ay - bh : hy === 100 ? ay : ay - bh / 2;
  }
  return {
    x: Math.round(l),
    y: Math.round(t),
    width: Math.max(1, Math.round(bw)),
    height: Math.max(1, Math.round(bh)),
  };
}

const HANDLES: Handle[] = [
  [0, 0],
  [50, 0],
  [100, 0],
  [0, 50],
  [100, 50],
  [0, 100],
  [50, 100],
  [100, 100],
];
const CURSOR: Record<string, string> = {
  "0 0": "nwse-resize",
  "100 100": "nwse-resize",
  "100 0": "nesw-resize",
  "0 100": "nesw-resize",
  "50 0": "ns-resize",
  "50 100": "ns-resize",
  "0 50": "ew-resize",
  "100 50": "ew-resize",
};

function ImageEdit({ take: t, ...shared }: { take: Take } & Shared) {
  const w = t.width ?? 1;
  const h = t.height ?? 1;
  const [open, setOpen] = useState("Crop");
  const [ratio, setRatio] = useState(0);
  const [crop, setCrop] = useState<Box>(fitBox(w, h, 0));
  const [size, setSize] = useState<{ width?: number; height?: number }>({});
  const [rotate, setRotate] = useState<90 | 180 | 270 | null>(null);
  const [flip, setFlip] = useState<"horizontal" | "vertical" | null>(null);
  const [pad, setPad] = useState<number | null>(null);
  const [color, setColor] = useState("#000000");
  const [clear, setClear] = useState(false);
  const [format, setFormat] = useState<string | null>(null);
  const pic = useRef<HTMLDivElement>(null);
  // a drag on the picture: a new box from a point, or a handle (or the box) of the box it started on
  const from = useRef<{ at: [number, number]; hd?: Handle; box: Box } | null>(null);
  const cropped = crop.width !== w || crop.height !== h;

  const input: Input = { take_id: t.id };
  if (cropped) input.crop = crop;
  if (size.width || size.height) input.resize = size;
  if (rotate) input.rotate = rotate;
  if (flip) input.flip = flip;
  if (pad)
    input.extend = {
      top: pad,
      right: pad,
      bottom: pad,
      left: pad,
      color: clear ? "transparent" : color,
    };
  if (format) input.format = format;
  const call: [string, Input] | null = Object.keys(input).length > 1 ? ["edit_image", input] : null;

  const at = (e: React.PointerEvent): [number, number] => {
    const r = pic.current!.getBoundingClientRect();
    return [
      Math.min(w, Math.max(0, ((e.clientX - r.left) / (r.width || 1)) * w)),
      Math.min(h, Math.max(0, ((e.clientY - r.top) / (r.height || 1)) * h)),
    ];
  };
  const cw = cropped ? crop.width : w;
  const ch = cropped ? crop.height : h;
  const label = RATIOS.find(([, v]) => v === ratio)?.[0] ?? "Free";
  const resized = size.width
    ? `${size.width}×${Math.round((size.width * ch) / cw)}`
    : size.height
      ? `${Math.round((size.height * cw) / ch)}×${size.height}`
      : "";
  const flipName = flip === "horizontal" ? "Across" : flip === "vertical" ? "Down" : "";
  const formatName = FORMATS.find(([f]) => f === format)![1];
  /** a crop size typed: the box keeps its centre, inside the picture */
  const sized = (bw: number | null, bh: number | null) => {
    const width = Math.min(w, bw ?? crop.width);
    const height = Math.min(h, bh ?? crop.height);
    const cx = crop.x + crop.width / 2;
    const cy = crop.y + crop.height / 2;
    setRatio(0);
    setCrop({
      x: Math.round(Math.min(w - width, Math.max(0, cx - width / 2))),
      y: Math.round(Math.min(h - height, Math.max(0, cy - height / 2))),
      width,
      height,
    });
  };
  const tools: Tool[] = [
    {
      name: "Crop",
      value: cropped ? `${label} · ${crop.width} × ${crop.height}` : "Off",
      body: (
        <>
          <Num label="Width" max={w} value={crop.width} onChange={(v) => sized(v, null)} />
          <span className="text-t2">×</span>
          <Num label="Height" max={h} value={crop.height} onChange={(v) => sized(null, v)} />
        </>
      ),
    },
    {
      name: "Resize",
      value: resized || "Off",
      body: (
        <>
          <Num
            label="Width"
            max={8192}
            value={size.width ?? null}
            onChange={(v) => setSize(v ? { width: v } : {})}
          />
          <Num
            label="Height"
            max={8192}
            value={size.height ?? null}
            onChange={(v) => setSize(v ? { height: v } : {})}
          />
        </>
      ),
    },
    {
      name: "Rotate",
      value: rotate ? `${rotate}°` : "Off",
      body: (
        <Picks
          list={
            [
              [90, "90°"],
              [180, "180°"],
              [270, "270°"],
            ] as const
          }
          value={rotate}
          onPick={(d) => setRotate(rotate === d ? null : d)}
        />
      ),
    },
    {
      name: "Flip",
      value: flipName || "Off",
      body: (
        <Picks
          list={
            [
              ["horizontal", "Across"],
              ["vertical", "Down"],
            ] as const
          }
          value={flip}
          onPick={(f) => setFlip(flip === f ? null : f)}
        />
      ),
    },
    {
      name: "Extend",
      value: pad ? `${pad} px` : "Off",
      body: (
        <>
          <Num label="Pixels per side" min={0} max={4096} value={pad} onChange={setPad} />
          <input
            type="color"
            aria-label="Colour"
            value={color}
            disabled={clear}
            onChange={(e) => setColor(e.target.value)}
            className="h-8 w-10 rounded-lg"
          />
          <button
            type="button"
            aria-pressed={clear}
            className="chip h-chip-sm"
            onClick={() => setClear(!clear)}
          >
            Transparent
          </button>
        </>
      ),
    },
    {
      name: "Convert",
      value: format ? formatName : (t.content_type.split("/")[1]?.toUpperCase() ?? ""),
      body: <Picks list={FORMATS} value={format} onPick={setFormat} />,
    },
  ];
  const changes: Change[] = [
    ...(cropped
      ? [[`Crop ${label} · ${crop.width}×${crop.height}`, () => setCrop(fitBox(w, h, 0))] as Change]
      : []),
    ...(resized ? [[`Resize ${resized}`, () => setSize({})] as Change] : []),
    ...(rotate ? [[`Rotate ${rotate}°`, () => setRotate(null)] as Change] : []),
    ...(flip ? [[`Flip ${flipName}`, () => setFlip(null)] as Change] : []),
    ...(pad ? [[`Extend ${pad} px`, () => setPad(null)] as Change] : []),
    ...(format ? [[`Convert ${formatName}`, () => setFormat(null)] as Change] : []),
  ];
  return (
    <EditLayout
      take={t}
      {...shared}
      tools={tools}
      open={open}
      onOpen={setOpen}
      changes={changes}
      call={call}
      head={
        open === "Crop" && (
          // TakeDialogs G8: the crop's ratios in the header while Crop is open
          <div className="seg" role="group" aria-label="Ratio">
            {RATIOS.map(([name, v]) => (
              <button
                key={name}
                type="button"
                aria-pressed={ratio === v}
                onClick={() => {
                  setRatio(v);
                  setCrop(fitBox(w, h, v));
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )
      }
      stage={
        <div className="relative min-h-[320px] flex-1 overflow-hidden rounded-pop bg-s1">
          <div
            ref={pic}
            className="absolute inset-4 m-auto max-h-[calc(100%-2rem)] max-w-[calc(100%-2rem)] touch-none bg-cover bg-center"
            style={{
              aspectRatio: `${w} / ${h}`,
              height: w / h < 16 / 9 ? "calc(100% - 2rem)" : undefined,
              width: w / h >= 16 / 9 ? "calc(100% - 2rem)" : undefined,
              backgroundImage: `url("${safeUrl(t.url)}")`,
            }}
            role="img"
            aria-label={t.title}
            onPointerDown={(e) => {
              if (open !== "Crop") return;
              // G8: a handle resizes the box, the box moves, the picture outside it draws a new one
              const hd = (e.target as HTMLElement).dataset.hd?.split(" ").map(Number) as
                Handle | undefined;
              from.current = { at: at(e), hd, box: crop };
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const f = from.current;
              if (!f) return;
              const p = at(e);
              setCrop(
                f.hd
                  ? editBox(f.box, f.hd, p[0] - f.at[0], p[1] - f.at[1], w, h, ratio)
                  : dragBox(f.at, p, w, h, ratio),
              );
            }}
            onPointerUp={() => (from.current = null)}
          >
            {(open === "Crop" || cropped) && (
              <div
                aria-label="Crop box"
                data-hd="50 50"
                className="absolute cursor-move rounded-[4px] border-2 border-a1 shadow-[0_0_0_999px_color-mix(in_srgb,var(--g)_55%,transparent)]"
                style={{
                  left: `${(crop.x / w) * 100}%`,
                  top: `${(crop.y / h) * 100}%`,
                  width: `${(crop.width / w) * 100}%`,
                  height: `${(crop.height / h) * 100}%`,
                }}
              >
                {/* the eight handles (G8): each drags its side or corner */}
                {open === "Crop" &&
                  HANDLES.map(([x, y]) => (
                    <span
                      key={`${x} ${y}`}
                      aria-hidden
                      data-hd={`${x} ${y}`}
                      className="absolute size-3 -translate-1/2 rounded-sm bg-a1"
                      style={{ left: `${x}%`, top: `${y}%`, cursor: CURSOR[`${x} ${y}`] }}
                    />
                  ))}
              </div>
            )}
          </div>
        </div>
      }
    />
  );
}

// --- the trim bar (video over its frames, audio over its waveform)

/** A range of a `len` s take: drag an end of the box to trim; elsewhere moves the playhead. */
export function TrimBar({
  len,
  span,
  onSpan,
  at,
  onSeek,
  style,
  height,
}: {
  len: number;
  span: [number, number];
  onSpan: (s: [number, number]) => void;
  at?: number;
  onSeek?: (t: number) => void;
  style: React.CSSProperties;
  height: number;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const end = useRef<0 | 1 | null>(null);
  const time = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return r2(Math.min(len, Math.max(0, ((e.clientX - r.left) / (r.width || 1)) * len)));
  };
  const move = (e: React.PointerEvent) => {
    const t = time(e);
    if (end.current === 0) onSpan([Math.min(t, span[1] - 0.1), span[1]]);
    else if (end.current === 1) onSpan([span[0], Math.max(t, span[0] + 0.1)]);
  };
  const pct = (t: number) => `${(t / (len || 1)) * 100}%`;
  return (
    <div
      ref={bar}
      aria-label="Trim"
      className="relative shrink-0 touch-none overflow-hidden rounded-lg bg-s2"
      style={{ height, ...style }}
      onPointerDown={(e) => {
        const t = time(e);
        const near = len * 0.04;
        end.current = Math.abs(t - span[0]) <= near ? 0 : Math.abs(t - span[1]) <= near ? 1 : null;
        if (end.current === null) onSeek?.(t);
        else e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={() => (end.current = null)}
    >
      <div
        className="pointer-events-none absolute inset-y-0 rounded-lg border-2 border-a1 bg-[color-mix(in_srgb,var(--a1)_14%,transparent)]"
        style={{ left: pct(span[0]), right: `calc(100% - ${pct(span[1])})` }}
      />
      {at !== undefined && (
        <div
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-t1"
          style={{ left: pct(at) }}
        />
      )}
    </div>
  );
}

// --- video

const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];

function VideoEdit({ take: t, ...shared }: { take: Take } & Shared) {
  const len = t.video?.duration_s ?? 0;
  const [open, setOpen] = useState("Trim");
  const [span, setSpan] = useState<[number, number]>([0, len]);
  const [at, setAt] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [mute, setMute] = useState(false);
  const [sound, setSound] = useState<Take | null>(null);
  const [picking, setPicking] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  const trimmed = span[0] > 0 || span[1] < len;

  const input: Input = { take_id: t.id };
  if (trimmed) input.trim = { start: span[0], end: span[1] };
  if (speed !== 1) input.speed = speed;
  if (mute) input.mute = true;
  if (sound) input.audio_take_id = sound.id;
  const call: [string, Input] | null = Object.keys(input).length > 1 ? ["edit_video", input] : null;

  const seek = (s: number) => {
    setAt(s);
    if (player.current) player.current.currentTime = s;
  };
  const range = `${clock(span[0])}–${clock(span[1])}`;
  const soundName = sound ? shortName(sound.title) : mute ? "Off" : "Original";
  const tools: Tool[] = [
    {
      name: "Trim",
      value: trimmed ? range : "Off",
      body: (
        <span className="mono text-meta text-t2">
          {clock(span[0])} – {clock(span[1])} · {r2(span[1] - span[0]).toFixed(2)} s
        </span>
      ),
    },
    {
      name: "Speed",
      value: `${speed}×`,
      body: (
        <Picks list={SPEEDS.map((s) => [s, `${s}×`] as const)} value={speed} onPick={setSpeed} />
      ),
    },
    {
      name: "Sound",
      value: soundName,
      body: (
        <>
          <Picks
            list={
              [
                [false, "Original"],
                [true, "Off"],
              ] as const
            }
            value={sound ? null : mute}
            onPick={(m) => {
              setMute(!!m);
              setSound(null);
            }}
          />
          <button
            type="button"
            aria-pressed={!!sound}
            className="chip h-chip-sm"
            onClick={() => setPicking(true)}
          >
            {sound ? shortName(sound.title) : "New sound…"}
          </button>
        </>
      ),
    },
  ];
  const changes: Change[] = [
    ...(trimmed ? [[`Trim ${range}`, () => setSpan([0, len])] as Change] : []),
    ...(speed !== 1 ? [[`Speed ${speed}×`, () => setSpeed(1)] as Change] : []),
    ...(mute ? [["Sound off", () => setMute(false)] as Change] : []),
    ...(sound ? [[`Sound ${shortName(sound.title)}`, () => setSound(null)] as Change] : []),
  ];
  return (
    <>
      <EditLayout
        take={t}
        {...shared}
        tools={tools}
        open={open}
        onOpen={setOpen}
        changes={changes}
        call={call}
        head={
          <>
            {/* TakeDialogs G9: the frame under the playhead saved as an image, and the time */}
            <button
              type="button"
              className="chip"
              disabled={shared.saving}
              onClick={() => shared.onSave("frame_image", { take_id: t.id, at })}
            >
              Save frame
            </button>
            <span className="mono text-meta text-t2" aria-label="Playhead">
              {clock(at)} / {clock(len)}
            </span>
          </>
        }
        stage={
          <>
            <div className="flex min-h-[280px] flex-1 items-center justify-center overflow-hidden rounded-pop bg-black">
              <video
                ref={player}
                src={safeUrl(t.url) ?? undefined}
                poster={safeUrl(t.thumb_url) ?? undefined}
                muted
                playsInline
                aria-label={t.title}
                className="max-h-full max-w-full object-contain"
                onClick={(e) =>
                  void (e.currentTarget.paused ? e.currentTarget.play() : e.currentTarget.pause())
                }
                onTimeUpdate={(e) => setAt(r2(e.currentTarget.currentTime))}
              />
            </div>
            <TrimBar
              len={len}
              span={span}
              onSpan={setSpan}
              at={at}
              onSeek={seek}
              height={48}
              style={{
                backgroundImage: `url("${safeUrl(t.thumb_url)}")`,
                backgroundSize: "auto 100%",
                backgroundRepeat: "repeat-x",
              }}
            />
          </>
        }
      />
      <GalleryPicker
        kind="audio"
        open={picking}
        onClose={() => setPicking(false)}
        max={1}
        title="New sound"
        onPick={([s]) => {
          setPicking(false);
          if (s) {
            setSound(s);
            setMute(false);
          }
        }}
      />
    </>
  );
}

// --- audio

const WAVE: React.CSSProperties = {
  background:
    "repeating-linear-gradient(90deg, var(--ln) 0 2px, transparent 2px 6px) center / 100% 48px no-repeat",
};

function AudioEdit({ take: t, ...shared }: { take: Take } & Shared) {
  const len = t.audio?.duration_s ?? 0;
  const [open, setOpen] = useState("Trim");
  const [span, setSpan] = useState<[number, number]>([0, len]);
  const [at, setAt] = useState(0);
  const [db, setDb] = useState(0);
  const [join, setJoin] = useState<Take[]>([t]);
  const [picking, setPicking] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  const drag = useRef<number | null>(null);
  const trimmed = span[0] > 0 || span[1] < len;
  // a join saves the sounds as they are: Trim and Volume wait while it holds two or more
  const joining = join.length >= 2;

  const input: Input = { take_id: t.id };
  if (trimmed) input.trim = { start: span[0], end: span[1] };
  if (db) input.volume_db = db;
  const call: [string, Input] | null = joining
    ? ["join_audio", { take_ids: join.map((x) => x.id) }]
    : Object.keys(input).length > 1
      ? ["edit_audio", input]
      : null;

  const dB = db < 0 ? `−${-db} dB` : db > 0 ? `+${db} dB` : "0 dB";
  const range = `${clock(span[0], 0)}–${clock(span[1], 0)}`;
  const tools: Tool[] = [
    {
      name: "Trim",
      value: trimmed ? range : "Off",
      off: joining ? "Not with Join" : undefined,
      body: (
        <span className="mono text-meta text-t2">
          {clock(span[0], 1)} – {clock(span[1], 1)}
        </span>
      ),
    },
    {
      name: "Volume",
      value: dB,
      off: joining ? "Not with Join" : undefined,
      body: (
        <label className="flex grow items-center gap-2 text-ui">
          <Range
            min={-30}
            max={20}
            step={1}
            value={db}
            aria-label="Volume"
            onChange={(e) => setDb(e.target.valueAsNumber)}
            className="grow"
          />
        </label>
      ),
    },
    {
      name: "Join",
      value: joining ? String(join.length) : "Off",
      body: (
        <div className="flex w-full flex-col gap-1.5">
          <ol className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Join in order">
            {join.map((x, i) => (
              <li
                key={x.id}
                draggable
                onDragStart={() => (drag.current = i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  const from = drag.current;
                  drag.current = null;
                  if (from === null || from === i) return;
                  const next = [...join];
                  next.splice(i, 0, ...next.splice(from, 1));
                  setJoin(next);
                }}
                className="flex h-8 cursor-grab items-center gap-2 rounded-lg bg-s2 px-2.5 text-ui"
              >
                <span className="grow truncate">{shortName(x.title)}</span>
                {x.audio && (
                  <span className="mono text-meta text-t2">{clock(x.audio.duration_s, 0)}</span>
                )}
                {i > 0 && (
                  <button
                    type="button"
                    aria-label={`Leave out ${x.title}`}
                    onClick={() => setJoin(join.filter((y) => y.id !== x.id))}
                  >
                    <X size={12} aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ol>
          {join.length < 8 && (
            <button
              type="button"
              className="dashed h-8 self-start"
              onClick={() => setPicking(true)}
            >
              Add…
            </button>
          )}
        </div>
      ),
    },
  ];
  const changes: Change[] = joining
    ? [[`Join ${join.length}`, () => setJoin([t])]]
    : [
        ...(trimmed ? [[`Trim ${range}`, () => setSpan([0, len])] as Change] : []),
        ...(db ? [[`Volume ${dB}`, () => setDb(0)] as Change] : []),
      ];
  return (
    <>
      <EditLayout
        take={t}
        {...shared}
        tools={tools}
        open={open}
        onOpen={setOpen}
        changes={changes}
        call={call}
        head={
          <span className="mono text-meta text-t2" aria-label="Playhead">
            {clock(at, 0)} / {clock(len, 0)}
          </span>
        }
        stage={
          <>
            <TrimBar
              len={len}
              span={span}
              onSpan={setSpan}
              at={at}
              onSeek={(s) => {
                setAt(s);
                if (player.current) player.current.currentTime = s;
              }}
              height={160}
              style={{ ...WAVE, border: "1px dashed var(--dash)", borderRadius: 12 }}
            />
            <audio
              ref={player}
              src={safeUrl(t.url) ?? undefined}
              controls
              className="w-full"
              onTimeUpdate={(e) => setAt(r2(e.currentTarget.currentTime))}
            />
          </>
        }
      />
      <GalleryPicker
        kind="audio"
        open={picking}
        onClose={() => setPicking(false)}
        max={8 - join.length}
        title="Join audio"
        onPick={(more) => {
          setPicking(false);
          setJoin([...join, ...more.filter((m) => !join.some((x) => x.id === m.id))].slice(0, 8));
        }}
      />
    </>
  );
}

/** The Gallery's toast (board Saved as new): Saving… (it stays), then the new take with Undo (10 s; kit Toast). */
export function SavedToast({
  state,
  onUndo,
  onClose,
}: {
  state: { saving: true } | { saving: false; title: string };
  onUndo: () => void;
  onClose: () => void;
}) {
  return state.saving ? (
    <Toast key="saving" tone="wait" ms={null}>
      Saving…
    </Toast>
  ) : (
    <Toast
      key="saved"
      tone="ok"
      undo
      onClose={onClose}
      actions={
        <button type="button" className="chip" onClick={onUndo}>
          Undo
        </button>
      }
    >
      Saved · {shortName(state.title)}
    </Toast>
  );
}
