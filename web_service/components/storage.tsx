"use client";
// Settings › You › Storage (plan 78, docs/mock/Storage.dc.html ST1-ST6; design system StorageBar). Everyone: their
// takes by kind (ST3). An admin: per host (this Mac first) the disks, the kind bar and a row per kind, Models and
// Takes & media opening to their items (ST1, ST2, ST6); Measure, and a measure on open when the last is over an hour
// old (ST4); Clear caches (ST5). No deletes here: menus jump to Models and Gallery. Read again every 2.5 s while a
// host measures.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Eraser,
  FolderOpen,
  HardDrive,
  Images,
  MoreHorizontal,
  RefreshCw,
} from "lucide-react";
import { openMenu, type Item, type Menu } from "@/components/context-menu";
import { ErrorNote, Modal, PageHeader } from "@/components/kit";
import { reveal, revealOff } from "@/components/models/folders";
import { api, message, ok } from "@/lib/api";
import { desktop } from "@/lib/desktop";
import { ago } from "@/lib/hosts";
import {
  appRows,
  count,
  diskBar,
  diskLine,
  gb,
  hostKinds,
  KINDS,
  latest,
  needsMeasure,
  stamp,
  TAKE_KINDS,
  type HostStorage,
  type Kind,
  type Storage,
} from "@/lib/storage";

const PANEL = "panel flex min-w-0 flex-col gap-3 p-[18px]";
const when = (iso: string | undefined, now: number) =>
  !iso ? "" : now - Date.parse(iso) < 60_000 ? "Just now" : ago(iso, now);

/** Show in Finder: absent in a browser (or with no path), greyed with why for another host or an unplugged drive. */
function finder(host: string, path: string | undefined, id: string, connected = true): Item {
  if (!path || !desktop()?.reveal) return null;
  return {
    id,
    label: "Show in Finder",
    icon: FolderOpen,
    off: revealOff(host, connected) ?? undefined,
    onPick: () => reveal(path),
  };
}

export function StorageSection() {
  const [s, setS] = useState<Storage | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  // a measure asked and not yet seen (no host measuring yet, no new measured_at): the page shows Measuring…
  const [asked, setAsked] = useState<{ at: number; before: string } | null>(null);
  const [clearing, setClearing] = useState<HostStorage | null>(null);
  const tried = useRef(false);

  // the answer last read (the stamp a measure is asked against) and Measure itself, for the first answer's measure
  const last = useRef<Storage | null>(null);
  const measure = useRef<() => void>(() => {});

  const load = useCallback(() => {
    ok(api.GET("/v1/studio/storage"))
      .then((r) => {
        const t = Date.now();
        last.current = r;
        setS(r);
        setNow(t);
        setError("");
        setAsked((a) =>
          a &&
          (r.hosts?.some((h) => h.measuring) || stamp(r.hosts) !== a.before || t - a.at > 60_000)
            ? null
            : a,
        );
        // decision 9: measure on open when the last count is over an hour old
        if (!tried.current) {
          tried.current = true;
          if (needsMeasure(r.hosts, t)) measure.current();
        }
      })
      .catch((e) => setError(message(e)));
  }, []);

  const ask = useCallback(
    async (path: "measure" | "clear-caches", host?: string) => {
      try {
        if (path === "measure")
          await ok(api.POST("/v1/studio/admin/storage/measure", { body: host ? { host } : {} }));
        else await ok(api.POST("/v1/studio/admin/storage/clear-caches", { body: { host: host! } }));
        setAsked({ at: Date.now(), before: stamp(last.current?.hosts) });
        load();
      } catch (e) {
        setError(message(e));
      }
    },
    [load],
  );
  useEffect(() => {
    measure.current = () => void ask("measure");
  }, [ask]);

  useEffect(load, [load]);
  // the "2 min ago" moves on
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const measuring = !!asked || !!s?.hosts?.some((h) => h.measuring);
  useEffect(() => {
    if (!measuring) return;
    const t = setInterval(() => !document.hidden && load(), 2_500);
    return () => clearInterval(t);
  }, [measuring, load]);
  const admin = !!s?.hosts;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Storage">
        {measuring ? (
          <span role="status" className="flex items-center gap-2 text-meta text-t2">
            <i aria-hidden className="spin size-3.5 rounded-full border-2 border-s5 border-t-a1" />
            Measuring…
          </span>
        ) : (
          s && (
            <span className="text-meta text-t2">
              {admin ? when(latest(s.hosts), now) : "Just now"}
            </span>
          )
        )}
        {admin && !measuring && (
          <button
            type="button"
            className="chip h-chip-sm gap-1.5 text-[12px]"
            onClick={() => void ask("measure")}
          >
            <RefreshCw size={14} aria-hidden /> Measure
          </button>
        )}
      </PageHeader>
      {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
      {s &&
        (admin ? (
          (s.hosts!.length ? s.hosts! : [undefined]).map((h, i, all) => (
            <HostSection
              key={h?.host ?? ""}
              s={s}
              h={h}
              first={i === 0}
              multi={all.length > 1}
              onClear={setClearing}
            />
          ))
        ) : (
          <UserTakes s={s} />
        ))}
      <Modal
        open={!!clearing}
        onClose={() => setClearing(null)}
        title="Clear caches?"
        width="w-[min(92vw,420px)]"
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              onClick={() => {
                const h = clearing!;
                setClearing(null);
                void ask("clear-caches", h.host);
              }}
            >
              Clear {gb(clearing?.caches?.bytes ?? 0)}
            </button>
          ),
        }}
      >
        <dl className="m-0 grid grid-cols-[1fr_auto] gap-y-2 text-ui">
          <dt>LoRAs</dt>
          <dd className="mono m-0 text-right">{gb(clearing?.caches?.loras ?? 0)}</dd>
          <dt>Downloads</dt>
          <dd className="mono m-0 text-right">{gb(clearing?.caches?.downloads ?? 0)}</dd>
        </dl>
      </Modal>
    </div>
  );
}

/** The bar's segments (each at least 4 px; empty ones left out) and its legend; `null` total: the waiting track. */
function Bar({ parts, total }: { parts: [string, string, number][]; total: number | null }) {
  return (
    <>
      <span className={`sbar ${total == null ? "wait" : ""}`} aria-hidden>
        {total != null &&
          total > 0 &&
          parts
            .filter(([, , b]) => b > 0)
            .map(([label, color, b]) => (
              <i key={label} style={{ flex: `0 0 ${(b / total) * 100}%`, background: color }} />
            ))}
      </span>
      <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-meta text-t2">
        {parts.map(([label, color]) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <i aria-hidden className="size-2 rounded-[3px]" style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
    </>
  );
}

function BarCard({
  title,
  total,
  parts,
}: {
  title: string;
  total: number | null;
  parts: [string, string, number][];
}) {
  return (
    <section aria-label={title} className={PANEL}>
      <div className="flex items-center gap-2">
        <span className="text-micro font-semibold text-t2">{title}</span>
        <span className="grow" />
        {total == null ? (
          <Shim />
        ) : (
          <span className="mono text-[15px] font-medium">{gb(total, true)}</span>
        )}
      </div>
      <Bar parts={parts} total={total} />
    </section>
  );
}

const Shim = () => <span aria-label="Measuring" className="shim" />;

/** One size row: kind square, name, tags, count, size (null: shimmer), ⋯ when it has a menu; `open` set: it opens. */
function Row({
  name,
  color,
  sub,
  dash,
  tags,
  cnt,
  size,
  whole,
  menu,
  open,
  onToggle,
}: {
  name: string;
  color?: string;
  sub?: boolean;
  dash?: boolean;
  tags?: ReactNode;
  cnt?: string;
  size: number | null;
  whole?: boolean;
  menu?: Menu;
  open?: boolean;
  onToggle?: () => void;
}) {
  const items = menu?.items.filter((x) => x && x !== "-") ?? [];
  const m = items.length ? menu : undefined;
  return (
    <li
      className={`${sub ? "sub" : ""} ${dash ? "dash" : ""} ${onToggle ? "cursor-pointer" : ""}`}
      onContextMenu={m ? (e) => openMenu(e, m) : undefined}
      onClick={(e) => onToggle && !(e.target as Element).closest("button") && onToggle()}
    >
      {!sub && !dash && (
        <span className="inline-flex w-[18px] text-t2">
          {onToggle && (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Close" : "Open"} ${name}`}
              onClick={onToggle}
              className="inline-grid"
            >
              {open ? (
                <ChevronDown size={16} aria-hidden />
              ) : (
                <ChevronRight size={16} aria-hidden />
              )}
            </button>
          )}
        </span>
      )}
      {color && (
        <i aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: color }} />
      )}
      {sub ? <span className="truncate">{name}</span> : <b className="font-semibold">{name}</b>}
      {tags}
      <span className="grow" />
      {cnt && <span className="mono text-meta text-t2">{cnt}</span>}
      {size == null ? (
        <Shim />
      ) : (
        <span
          className={`mono min-w-16 text-right font-medium ${sub ? "text-meta text-[var(--t1b)]" : ""}`}
        >
          {gb(size, whole)}
        </span>
      )}
      {m ? (
        <button
          type="button"
          aria-label={`Actions for ${name}`}
          aria-haspopup="menu"
          className="mo"
          onClick={(e) => openMenu(e, m)}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      ) : (
        <span aria-hidden className="w-7 shrink-0" />
      )}
    </li>
  );
}

const Tag = ({ warn, children }: { warn?: boolean; children: ReactNode }) => (
  <span
    className={`tag text-t2 ${warn ? "bg-[color-mix(in_srgb,var(--warn)_18%,var(--s3))] text-warn" : ""}`}
  >
    {children}
  </span>
);

/** A take kind's rows (a user's, or inside an admin's Takes & media), then "Deleted, not yet freed" when any. */
function takeRows(s: Storage, sub: boolean, go: (url: string) => void) {
  const rows = s.takes.kinds.map((k) => {
    const [label, color] = TAKE_KINDS[k.kind];
    return (
      <Row
        key={k.kind}
        sub={sub}
        name={label}
        color={color}
        cnt={count(k.count)}
        size={k.bytes}
        menu={{
          title: label,
          items: [
            k.kind !== "thumbnails" && {
              id: "storage.kind.gallery",
              label: "Open in Gallery",
              icon: Images,
              onPick: () => go(`/gallery?kind=${k.kind}`),
            },
          ],
        }}
      />
    );
  });
  if (s.takes.deleted)
    rows.push(
      <Row
        key="deleted"
        sub={sub}
        name="Deleted, not yet freed"
        cnt={count(s.takes.deleted.count)}
        size={s.takes.deleted.bytes}
      />,
    );
  return rows;
}

/** ST3: a user's own takes. */
function UserTakes({ s }: { s: Storage }) {
  const router = useRouter();
  return (
    <>
      <BarCard
        title="Your takes"
        total={s.takes.bytes}
        parts={s.takes.kinds.map(
          (k) => [...TAKE_KINDS[k.kind], k.bytes] as [string, string, number],
        )}
      />
      <ul aria-label="Your takes" className="rows">
        {takeRows(s, false, router.push)}
      </ul>
    </>
  );
}

/** ST1, ST2, ST6: one host's disks, kind bar and rows (Takes & media and Database in the first). */
function HostSection({
  s,
  h,
  first,
  multi,
  onClear,
}: {
  s: Storage;
  h?: HostStorage;
  first: boolean;
  multi: boolean;
  onClear: (h: HostStorage) => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Set<Kind>>(new Set());
  const toggle = (k: Kind) =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(k)) n.add(k);
      return n;
    });
  const { parts, total, unplugged } = hostKinds(h, s, first);
  const host = h?.host ?? "";
  const here = h?.models?.disks.find((d) => d.here)?.disk;
  const title = [
    "helmstudio",
    multi && host,
    unplugged && here && (here === "This Mac" ? "this Mac" : here),
  ]
    .filter(Boolean)
    .join(" · ");
  const shown = KINDS.filter(([k]) => k in parts);
  const m = h?.models;
  const top = m?.items.slice(0, 6) ?? [];
  const rest = m?.items.slice(6) ?? [];
  return (
    <>
      {!!h?.disks.length && (
        <section aria-label={multi ? `Disks · ${host}` : "Disks"} className={PANEL}>
          <span className="text-micro font-semibold text-t2">
            {multi ? `Disks · ${host}` : "Disks"}
          </span>
          <div className="grid gap-4 sm:grid-cols-2">
            {h.disks.map((d) => {
              const [app, other] = diskBar(d);
              return (
                <div
                  key={d.root}
                  className={`flex flex-col gap-2 rounded-[18px_18px_18px_6px] p-3.5 ${d.connected ? "bg-s2" : "shadow-[inset_0_0_0_1px_var(--ln)]"}`}
                >
                  <div className="flex items-center gap-2">
                    <HardDrive size={20} aria-hidden className="text-t2" />
                    <b className="text-ui font-semibold">{d.name}</b>
                    <span className="grow" />
                    <span className="mono text-meta text-t2">{diskLine(d)}</span>
                  </div>
                  {d.connected && (
                    <span className="sbar" aria-hidden>
                      {app > 0 && <i style={{ flex: `0 0 ${app}%`, background: "var(--a1)" }} />}
                      {other > 0 && (
                        <i style={{ flex: `0 0 ${other}%`, background: "var(--ln)" }} />
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-x-3.5 text-meta text-t2">
            {[
              ["helmstudio", "var(--a1)"],
              ["Other", "var(--ln)"],
              ["Free", "var(--s4)"],
            ].map(([l, c]) => (
              <span key={l} className="inline-flex items-center gap-1.5">
                <i aria-hidden className="size-2 rounded-[3px]" style={{ background: c }} />
                {l}
              </span>
            ))}
          </div>
        </section>
      )}
      <BarCard
        title={title}
        total={total}
        parts={shown.map(([k, label, color]) => [label, color, parts[k] ?? 0])}
      />
      <ul aria-label={title} className="rows">
        {shown.map(([k, label, color]) => {
          const size = parts[k] ?? null;
          if (k === "models")
            return [
              <Row
                key={k}
                name={label}
                color={color}
                size={size}
                whole
                tags={
                  m &&
                  m.disks.length > 1 &&
                  m.disks.map((d) => (
                    <Tag key={d.disk} warn={!d.connected}>
                      {gb(d.bytes, true)} {d.here ? "here" : `on ${d.disk}`}
                      {!d.connected && " · not connected"}
                    </Tag>
                  ))
                }
                open={m ? open.has(k) : undefined}
                onToggle={m ? () => toggle(k) : undefined}
                menu={{
                  title: label,
                  items: [
                    {
                      id: "storage.models.open",
                      label: "Open in Models",
                      icon: Boxes,
                      onPick: () => router.push("/models"),
                    },
                  ],
                }}
              />,
              ...(m && open.has(k)
                ? [
                    ...top.map((it) => (
                      <Row
                        key={`${it.model}/${it.variant ?? ""}`}
                        sub
                        name={it.title}
                        tags={
                          !it.here && (
                            <Tag warn={!it.connected}>
                              {it.disk}
                              {!it.connected && " · not connected"}
                            </Tag>
                          )
                        }
                        size={it.bytes}
                        menu={{
                          title: it.title,
                          items: [
                            {
                              id: "storage.model.open",
                              label: "Open in Models",
                              icon: Boxes,
                              onPick: () =>
                                router.push(`/models?model=${encodeURIComponent(it.model)}`),
                            },
                            finder(host, it.path, "storage.model.finder", it.connected),
                          ],
                        }}
                      />
                    )),
                    rest.length > 0 && (
                      <Row
                        key="more"
                        sub
                        name={`${rest.length} more`}
                        size={rest.reduce((a, x) => a + x.bytes, 0)}
                      />
                    ),
                    m.other.count > 0 && (
                      <Row
                        key="other"
                        dash
                        name="Not helmstudio’s"
                        cnt={`${count(m.other.count)} folder${m.other.count === 1 ? "" : "s"}`}
                        size={m.other.bytes}
                        menu={{
                          title: "Not helmstudio’s",
                          items: [finder(host, m.other.path, "storage.finder")],
                        }}
                      />
                    ),
                  ]
                : []),
            ];
          if (k === "takes")
            return [
              <Row
                key={k}
                name={label}
                color={color}
                cnt={`${count(s.takes.count)} takes`}
                size={size}
                whole
                open={open.has(k)}
                onToggle={() => toggle(k)}
                menu={{
                  title: label,
                  items: [
                    {
                      id: "storage.kind.gallery",
                      label: "Open in Gallery",
                      icon: Images,
                      onPick: () => router.push("/gallery"),
                    },
                  ],
                }}
              />,
              ...(open.has(k) ? takeRows(s, true, router.push) : []),
            ];
          if (k === "caches")
            return (
              <Row
                key={k}
                name={label}
                color={color}
                size={size}
                whole
                menu={
                  h?.caches && {
                    title: label,
                    items: [
                      {
                        id: "storage.caches.clear",
                        label: "Clear…",
                        icon: Eraser,
                        off: h.caches.bytes ? undefined : "Nothing to clear",
                        onPick: () => onClear(h),
                      },
                      "-",
                      finder(host, h.caches.path, "storage.finder"),
                    ],
                  }
                }
              />
            );
          if (k === "app") {
            const rows = h?.app ? appRows(h.app) : [];
            return [
              <Row
                key={k}
                name={label}
                color={color}
                size={size}
                whole
                open={rows.length ? open.has(k) : undefined}
                onToggle={rows.length ? () => toggle(k) : undefined}
                menu={{ title: label, items: [finder(host, h?.app?.path, "storage.finder")] }}
              />,
              ...(open.has(k) ? rows.map(([n, b]) => <Row key={n} sub name={n} size={b} />) : []),
            ];
          }
          return <Row key={k} name={label} color={color} size={size} whole />;
        })}
      </ul>
    </>
  );
}
