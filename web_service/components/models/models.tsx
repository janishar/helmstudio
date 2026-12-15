"use client";
// Models (docs/mock/Models.dc.html, ModelDownload.dc.html, ModelsLoras.dc.html): every model family and variant with
// its components and sizes, and its presence on each host (present, partial, missing, downloading with progress,
// hash mismatch), for everyone; admins download a variant to a host (licence shown and accepted first, the gated
// note) and delete it from one; a model's optional add-ons (API 1.36) are listed under it with their own Download and
// Delete. The LoRAs tab is the library (components/models/loras.tsx). While anything is
// downloading the list is read every 2 s (GET /v1/studio/models carries each job's bytes), else every 15 s.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { until, useDialogWait, useScreenTools } from "@/components/assistant/tools";
import { modelsTools, type Row } from "@/components/models/assistant";
import { EmptyState, ErrorNote, Info, Modal, PageHeader } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { openMenu, type Item } from "@/components/context-menu";
import {
  Check,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  MoreHorizontal,
  PanelRight,
  Power,
  Trash2,
  X,
} from "lucide-react";
import { useHostLabel } from "@/components/create/memory-chip";
import { FoldersChip, reveal, revealOff } from "@/components/models/folders";
import { LorasTab } from "@/components/models/loras";
import { readOff } from "@/components/models/off";
import { useUser } from "@/components/shell";
import { Switch } from "@/components/hub";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import {
  anyDownloading,
  bytesText,
  canDelete,
  copyNote,
  deleteCopies,
  diskText,
  downloadFolders,
  downloadPlan,
  folderById,
  folderOf,
  foldersOf,
  forHost,
  hostText,
  jobOpen,
  deviceNote,
  mediaText,
  percent,
  precisionTags,
  variantStored,
  runtimeTags,
  sharesText,
  stateText,
  titleOf,
  variantBytes,
} from "@/lib/models";

type List = S<"ModelList">;
type Model = S<"Model">;
type Variant = S<"ModelVariant">;
type VariantHost = S<"ModelVariantHost">;
type Addon = S<"ModelAddon">;
/** A right-click item the screen asks the selected variant's panel to open (its dialog). */
type Ask = { m: string; v: string; d: "download" | "delete" | "licence" };

/** The panel's target host at first: the assistant's, the picked host, else the first host it is not on. */
const firstTarget = (list: List, v: Variant, aim: string, host: string) =>
  aim || host || v.hosts.find((h) => h.state !== "present")?.host || list.hosts[0]?.host || "";

/** The model list, polled (fast while downloading) when the tab is visible; admins also get the model jobs. */
function useModels(admin: boolean) {
  const [list, setList] = useState<List | null>(null);
  const [jobs, setJobs] = useState<S<"ModelJob">[]>([]);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    ok(api.GET("/v1/studio/models"))
      .then((l) => {
        setList(l);
        setError("");
      })
      .catch((e) => setError(message(e)));
    if (admin)
      ok(api.GET("/v1/studio/admin/model-jobs"))
        .then((j) => setJobs(j.jobs))
        .catch(() => undefined);
  }, [admin]);
  const fast = !!list && anyDownloading(list.models);
  useEffect(() => {
    const tick = () => !document.hidden && reload();
    tick();
    const t = setInterval(tick, fast ? 2_000 : 15_000);
    // a download just ended: look again soon rather than in 15 s, so Download is not offered on what is present
    const settle = fast ? undefined : setTimeout(tick, 3_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      clearTimeout(settle);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload, fast]);
  return { list, jobs, error, reload };
}

export function ModelsScreen({ tab, model: target }: { tab: "models" | "loras"; model?: string }) {
  const admin = !!useUser()?.roles.includes("admin");
  const { list, jobs, error, reload } = useModels(admin);
  const [host, setHost] = useState("");
  const hostLabel = useHostLabel();
  const [sel, setSel] = useState<{ model: string; variant: string } | null>(null);
  // the assistant's openRow: the row's target host, and the row as the panel shows it
  const [aim, setAim] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [menuError, setMenuError] = useState("");
  const row = useRef<Row | null>(null);
  const bind = useCallback((r: Row | null) => {
    row.current = r;
  }, []);
  // plan 70 (M18, M19): off models last; the Off n chip, pressed, lists only them
  const [offOnly, setOffOnly] = useState(false);
  const offN = (list?.models ?? []).filter((m) => m.off).length;
  if (offOnly && !offN && list) setOffOnly(false); // the last one turned on: the filter goes with its chip
  const all = byOff(forHost(list?.models ?? [], host)).filter((m) => !offOnly || m.off);
  // the caller's switch for the whole model (PUT/DELETE …/off); turning off also frees its memory on the hosts
  const turn = (m: Model, off: boolean) => {
    const path = { params: { path: { model: m.id } } };
    return ok(
      off
        ? api.PUT("/v1/studio/models/{model}/off", path)
        : api.DELETE("/v1/studio/models/{model}/off", path),
    )
      .then(() => (setMenuError(""), reload(), void readOff())) // Magic's 30 s off read, fresh
      .catch((e) => setMenuError(message(e)));
  };
  // ?model=<id or family> (a "Models ›" link, RedesignShell 3.6): pick it, scroll to it, ring it for 1.5 s, once
  const aimed = target
    ? list?.models.find((x) => x.id === target || x.family === target)
    : undefined;
  const landed = useRef(false);
  useEffect(() => {
    if (!aimed || landed.current) return;
    landed.current = true;
    const el = document.getElementById(`model-${aimed.id}`);
    el?.scrollIntoView?.({ block: "start" });
    el?.classList.add("lk-target");
  }, [aimed]);
  // past 8 models, the browser searches them (all loaded): name, family, variants
  const search = useSearch({
    items: all,
    text: (m) => [m.title, m.family, ...m.variants.map((v) => v.title)],
    id: (m) => m.id,
    onPick: (m) => setSel({ model: m.id, variant: m.variants[0]?.id ?? "" }),
  });
  const models = search.shown;
  const model = models.find((m) => m.id === (sel?.model ?? aimed?.id)) ?? models[0];
  const variant = model?.variants.find((v) => v.id === sel?.variant) ?? model?.variants[0];
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- the row is read when an action runs, after render
    modelsTools({
      admin,
      tab,
      list,
      jobs,
      host,
      shown: model && variant ? { m: model, v: variant, host: aim || host } : null,
      row: () => row.current,
      menu: (model, variant) => {
        const m = list?.models.find((x) => x.id === model);
        const v = m?.variants.find((x) => x.id === variant);
        return m && v ? cardMenuOf(m, v) : null;
      },
      openRow: async (model, variant, h) => {
        setHost((x) => (x && x !== h ? h : x));
        setSel({ model, variant });
        setAim(h);
        return until(
          () =>
            row.current?.m.id === model && row.current.v.id === variant && row.current.target === h,
          3000,
        );
      },
      reload,
    }),
  );
  // a variant card's right-click (docs/mock/ContextMenus.dc.html frame 10): selects it, then the panel's actions
  function cardMenuOf(
    m: Model,
    v: Variant,
  ): { title: string; items: Item[]; then: () => void } | null {
    if (!list) return null;
    const run = (d: Ask["d"]) => () => setAsk({ m: m.id, v: v.id, d });
    // the open panel's target host when it shows this variant, else the one it opens on
    const r = row.current;
    const target = r?.m.id === m.id && r.v.id === v.id ? r.target : firstTarget(list, v, aim, host);
    const plan = downloadPlan(list, v, target);
    const on = v.hosts.find((h) => h.host === target);
    return {
      title: m.off ? `${m.title} · Off` : `${m.title} · ${v.title}`,
      then: () => setSel({ model: m.id, variant: v.id }),
      items: [
        {
          id: "variant.open",
          label: "Open",
          icon: PanelRight,
          onPick: () => setSel({ model: m.id, variant: v.id }),
        },
        // M20: the whole model, for the caller (every user)
        {
          id: m.off ? "model.turn_on" : "model.turn_off",
          label: m.off ? "Turn on" : "Turn off",
          icon: Power,
          onPick: () => void turn(m, !m.off),
        },
        "-",
        {
          id: "variant.licence",
          label: "Licence",
          icon: FileText,
          off: plan.licence ? undefined : "No licence named",
          onPick: run("licence"),
        },
        {
          id: "variant.show_in_finder",
          yours: true, // your machine's own file window
          label: "Show in Finder", // greyed outside the Mac app, saying why (ModelFolders 5c)
          icon: FolderOpen,
          off: (on?.folder ? revealOff(target) : `Not on ${target}`) ?? undefined,
          onPick: () => reveal(folderOf(list, v, target)),
        },
        ...copyItems(list, v, target),
        admin && "-",
        admin &&
          (on?.state === "downloading" && on.job
            ? {
                id: "variant.cancel_download",
                label: "Cancel download",
                icon: X,
                // the panel's Cancel download's call
                onPick: () =>
                  void ok(
                    api.POST("/v1/studio/admin/model-jobs/{job_id}/cancel", {
                      params: { path: { job_id: on.job!.id } },
                    }),
                  )
                    .then(() => (setMenuError(""), reload()))
                    .catch((e) => setMenuError(message(e))),
              }
            : {
                id: "variant.download",
                label: "Download…",
                icon: Download,
                off: plan.blocked
                  ? plan.blocked[0].toUpperCase() + plan.blocked.slice(1)
                  : undefined,
                onPick: run("download"),
              }),
        admin && {
          id: "variant.delete",
          label: "Delete…",
          icon: Trash2,
          danger: true,
          off: canDelete(v, target) ? undefined : `Not on ${target}`,
          onPick: run("delete"),
        },
      ],
    };
  }
  function cardMenu(e: React.MouseEvent, m: Model, v: Variant) {
    const menu = cardMenuOf(m, v);
    if (menu && openMenu(e, { title: menu.title, items: menu.items })) menu.then();
  }
  // frame 1: the picked host's folders (Edit… is there), or every host with more than one
  const strips = !list
    ? []
    : host
      ? foldersOf(list, host).length
        ? [host]
        : []
      : list.hosts.filter((h) => (h.folders ?? []).length > 1).map((h) => h.host);
  // S6: the running downloads, for the Downloads chip (only while there are any)
  const running = (list?.models ?? []).flatMap((m) =>
    m.variants.flatMap((v) =>
      v.hosts
        .filter((h) => h.state === "downloading" && h.job)
        .map((h) => ({ m, v, h, p: percent(h.job) })),
    ),
  );
  const downloadsMenu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: "Downloads",
      items: running.flatMap(({ m, v, h, p }, i) => [
        i > 0 && ("-" as const),
        { label: `${m.title} · ${v.title}`, heading: true },
        {
          id: `variant.cancel_download.${h.job!.id}`,
          label: "Cancel download",
          icon: X,
          meta: `${h.host} · ${p == null ? "queued" : `${p}%`}`,
          onPick: () =>
            void ok(
              api.POST("/v1/studio/admin/model-jobs/{job_id}/cancel", {
                params: { path: { job_id: h.job!.id } },
              }),
            )
              .then(() => (setMenuError(""), reload()))
              .catch((err) => setMenuError(message(err))),
        },
      ]),
    });

  const header = (
    <PageHeader
      title="Models"
      tabs={
        <div role="tablist" aria-label="Library" className="seg">
          {(
            [
              ["models", "Models", "/models"],
              ["loras", "LoRAs", "/models?tab=loras"],
            ] as const
          ).map(([id, label, href]) => (
            <Link key={id} href={href} role="tab" aria-selected={tab === id}>
              {label}
            </Link>
          ))}
        </div>
      }
      search={
        tab === "models" &&
        search.show && (
          <SearchField {...search.field} label="Search models" className="w-60 max-md:w-full" />
        )
      }
    >
      {tab === "models" && offN > 0 && (
        <button
          type="button"
          className="chip h-chip-sm"
          aria-pressed={offOnly}
          onClick={() => setOffOnly((x) => !x)}
        >
          Off {offN}
          {offOnly && " ×"}
        </button>
      )}
      {admin && running.length > 0 && (
        <button
          type="button"
          className="chip h-chip-sm"
          aria-haspopup="menu"
          onClick={downloadsMenu}
        >
          Downloads {running.length}
        </button>
      )}
      {/* M8: the host's folders (on All hosts, each host with more than one) */}
      {list &&
        tab === "models" &&
        strips.map((h) => (
          <FoldersChip
            key={h}
            list={list}
            host={h}
            admin={admin}
            onChanged={reload}
            named={!host}
          />
        ))}
      <label className="chip h-chip-sm gap-1 pr-1">
        <span className="text-t2">Host ·</span>
        <select
          id="m-host"
          aria-label="Host"
          className="bg-transparent outline-none"
          value={host}
          onChange={(e) => setHost(e.target.value)}
        >
          <option value="">All hosts</option>
          {list?.hosts.map((h) => (
            <option key={h.host} value={h.host}>
              {hostLabel(h.host)}
              {h.live ? "" : " (offline)"}
            </option>
          ))}
        </select>
      </label>
    </PageHeader>
  );

  if (tab === "loras")
    return <LorasTab header={header} admin={admin} hosts={list?.hosts ?? []} host={host} />;

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pt-4 pb-6">
        {header}
        {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
        {menuError && <ErrorNote>{menuError}</ErrorNote>}
        {list && !all.length && (
          <EmptyState
            action={
              admin ? (
                <Link href="/settings?tab=hosts" className="chip">
                  Open Hosts
                </Link>
              ) : undefined
            }
          >
            No models yet
          </EmptyState>
        )}
        {search.q && !models.length && <NoMatch what="models" onClear={() => search.setQ("")} />}
        {models.map((m) => (
          <ModelSection
            key={m.id}
            list={list}
            m={m}
            q={search.q}
            selected={m.id === model?.id}
            picked={m.id === model?.id ? variant?.id : undefined}
            onPick={(v) => setSel({ model: m.id, variant: v })}
            onMenu={(e, v) => cardMenu(e, m, v)}
            addons={
              list && (m.addons ?? []).length > 0 ? (
                <Addons list={list} m={m} admin={admin} onChanged={reload} />
              ) : null
            }
          />
        ))}
      </main>
      {list && model && variant && (
        <VariantPanel
          key={`${model.id}/${variant.id}/${aim}`}
          aim={aim}
          bind={bind}
          list={list}
          m={model}
          v={list.models.find((x) => x.id === model.id)!.variants.find((x) => x.id === variant.id)!}
          admin={admin}
          host={host}
          jobs={jobs}
          onChanged={reload}
          onTurn={(off) => void turn(model, off)}
          ask={ask?.m === model.id && ask.v === variant.id ? ask : null}
          onMenu={(e) => {
            const mm = list.models.find((x) => x.id === model.id)!;
            cardMenu(
              e,
              mm,
              mm.variants.find((x) => x.id === variant.id)!,
            );
          }}
        />
      )}
    </>
  );
}

/** Off models last, each side in its order (M18). */
export const byOff = (ms: Model[]) => [...ms.filter((m) => !m.off), ...ms.filter((m) => m.off)];

/** A copy's word in Copies (frames 1, 5c): used, spare, partial, hash mismatch, not connected. */
const copyWord = (c: S<"ModelCopy">, used: string | null | undefined) =>
  c.state === "unplugged"
    ? "not connected"
    : c.folder === used
      ? "used"
      : c.state === "present"
        ? "spare"
        : c.state === "mismatch"
          ? "hash mismatch"
          : c.state;

/** The model card menu's Copies on <host> (frame 5c), when it is in more than one folder there. */
function copyItems(list: List, v: Variant, host: string): Item[] {
  const h = v.hosts.find((x) => x.host === host);
  if ((h?.copies?.length ?? 0) < 2) return [];
  return [
    "-",
    { label: `Copies on ${host}`, heading: true },
    ...h!.copies!.map((c) => ({
      id: `variant.copy.${c.folder}`,
      label: folderById(list, host, c.folder)?.name ?? c.folder,
      icon: c.folder === h!.folder ? Check : HardDrive,
      meta: copyWord(c, h!.folder),
    })),
  ];
}

/** A kind colour's cube: light at the top left, deep at the bottom right (styles/tokens.css kind-*). */
const kindCube = (k: string) =>
  `linear-gradient(155deg, color-mix(in srgb, var(${k}) 55%, #fff), color-mix(in srgb, var(${k}) 60%, #000))`;

/** The model's cube colour by what it makes: from API 1.79 a music or sound model in its kind colour (`sound`). */
export const cube = (m: Model) =>
  m.sound === "music"
    ? kindCube("--kind-music")
    : m.sound === "sound"
      ? kindCube("--kind-sound")
      : m.media.includes("video")
        ? "linear-gradient(155deg, #ffb07a, #e0457a)"
        : "linear-gradient(155deg, #7af5d6, #12967f)";

function ModelSection({
  list,
  m,
  selected,
  picked,
  onPick,
  onMenu,
  addons,
  q = "",
}: {
  list: List | null;
  m: Model;
  /** the search words, marked */
  q?: string;
  selected: boolean;
  picked: string | undefined;
  onPick: (variant: string) => void;
  onMenu?: (e: React.MouseEvent, v: Variant) => void;
  /** the model's optional add-ons, under its variants */
  addons?: React.ReactNode;
}) {
  const licences = new Set(m.variants.map((v) => v.licence?.id).filter(Boolean));
  return (
    <section
      id={`model-${m.id}`}
      aria-label={m.title}
      // M1: the picked row carries the ring, not its model
      data-selected={selected || undefined}
      className={`panel flex flex-col gap-3 p-4 ${m.off ? "model-off" : ""}`}
    >
      <div className="mh flex flex-wrap items-center gap-2.5">
        <span
          aria-hidden
          className="tile size-[30px] rounded-field"
          style={{ "--tile": cube(m) } as React.CSSProperties}
        />
        <h2 className="m-0 font-display text-lg font-bold">
          <Marked text={m.title} q={q} />
        </h2>
        <span className="tag">{mediaText(m)}</span>
        {m.off && <span className="tag off-tag">Off</span>}
        {runtimeTags(m).map((r) => (
          <span key={r} className="tag">
            {r}
          </span>
        ))}
        <span className="mono text-[12px] text-t2">{m.id}</span>
        <div className="grow" />
        {/* plan 81 (AceMusic AM3): ACE Music's one licence: its title on the card's line, before any download */}
        {m.family === "ace-music" && licences.size === 1 && (
          <span className="text-[12px] text-t2">
            {list?.licences.find((l) => licences.has(l.id))?.title}
          </span>
        )}
        {licences.size > 1 && (
          <span className="flex items-center text-[12px] text-t2">
            Licence per variant
            <Info>
              Each variant carries its own licence. It is shown before an admin downloads it.
            </Info>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {m.variants.map((v) => (
          <VariantCard
            key={v.id}
            list={list}
            m={m}
            v={v}
            picked={picked === v.id}
            onPick={() => onPick(v.id)}
            onMenu={onMenu && ((e) => onMenu(e, v))}
          />
        ))}
      </div>
      {addons}
    </section>
  );
}

/** docs/mock/Models.dc.html: "Optional add-ons" under a model, a dashed card each with its size, help, hosts and (for
 * admins) its own Download (to the first host it can go to: pick a host above for another) and Delete. */
function Addons({
  list,
  m,
  admin,
  onChanged,
}: {
  list: List;
  m: Model;
  admin: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="heading flex items-center">
        Add-ons
        <Info>
          Parts a few controls need, downloaded and deleted on their own. Every variant works
          without them; the controls that need one are greyed with &quot;… not downloaded&quot;
          until it is on the host.
        </Info>
      </h3>
      <div className="flex flex-col gap-1">
        {(m.addons ?? []).map((a) => (
          <AddonCard
            key={a.component}
            list={list}
            m={m}
            a={a}
            admin={admin}
            onChanged={onChanged}
          />
        ))}
      </div>
    </div>
  );
}

function AddonCard({
  list,
  m,
  a,
  admin,
  onChanged,
}: {
  list: List;
  m: Model;
  a: Addon;
  admin: boolean;
  onChanged: () => void;
}) {
  const [dialog, setDialog] = useState<"download" | "delete" | null>(null);
  const [notice, setNotice] = useState("");
  const down = a.hosts.find((h) => !downloadPlan(list, a, h.host).blocked)?.host;
  const del = a.hosts.find((h) => canDelete(a, h.host))?.host;
  // an add-on's menu (M3): Download… (to the first host it can go to), Delete… (from the first that has it)
  const menu = (e: React.MouseEvent) =>
    admin &&
    openMenu(e, {
      title: `${m.title} · ${a.title}`,
      items: [
        {
          id: "addon.download",
          label: "Download…",
          icon: Download,
          meta: down,
          off: down ? undefined : "Nothing to download",
          onPick: () => setDialog("download"),
        },
        "-",
        {
          id: "addon.delete",
          label: "Delete…",
          icon: Trash2,
          danger: true,
          meta: del,
          off: del ? undefined : "On no host",
          onPick: () => setDialog("delete"),
        },
      ],
    });
  return (
    <div
      onContextMenu={menu}
      // an add-on's row (M3, Cards 2.10's empty look): dashed until a host has it
      className="addon flex min-w-0 flex-col gap-1.5 rounded-[14px_14px_14px_6px] border border-dashed border-line px-3 py-2"
    >
      <div className="flex items-center gap-2">
        <b className="text-ui">{a.title}</b>
        <span className="tag">add-on</span>
        <span className="mono truncate text-meta text-t2">{a.tag ?? a.component}</span>
        <div className="grow" />
        <span className="mono text-meta">{bytesText(a.download_bytes)}</span>
        {admin && (
          <button type="button" className="mo" aria-label={`More for ${a.title}`} onClick={menu}>
            <MoreHorizontal size={16} aria-hidden />
          </button>
        )}
      </div>
      {a.help && <span className="text-[12px] text-t2">{a.help}</span>}
      <div className="flex flex-wrap items-center gap-1.5">
        {a.hosts.map((h) => (
          <HostChip key={h.host} list={list} h={h} label={`${a.title} on ${h.host}`} />
        ))}
      </div>
      {notice && (
        <p role="status" className="m-0 text-[12px] text-t2">
          {notice}
        </p>
      )}
      {down && dialog === "download" && (
        <DownloadDialog
          list={list}
          m={m}
          v={a}
          host={down}
          onClose={() => setDialog(null)}
          onDone={(j) => {
            setDialog(null);
            setNotice(`Download queued on ${j.host}.`);
            onChanged();
          }}
        />
      )}
      {del && (
        <Modal
          open={dialog === "delete"}
          onClose={() => setDialog(null)}
          title={`Delete ${m.title} · ${a.title} from ${del}?`}
          width="w-[min(94vw,440px)]"
        >
          <DeleteDialog
            list={list}
            m={m}
            v={a}
            host={del}
            folder={folderOf(list, a, del)}
            onClose={() => setDialog(null)}
            onDone={(j) => {
              setDialog(null);
              setNotice(`Delete queued on ${j.host}.`);
              onChanged();
            }}
          />
        </Modal>
      )}
    </div>
  );
}

const TAG_Q = "tag bg-[color-mix(in_srgb,var(--a1)_22%,var(--s4))]";
const TAG_SH = "tag bg-[color-mix(in_srgb,var(--a2)_22%,var(--s4))]";

function VariantCard({
  list,
  m,
  v,
  picked,
  onPick,
  onMenu,
}: {
  list: List | null;
  m: Model;
  v: Variant;
  picked: boolean;
  onPick: () => void;
  onMenu?: (e: React.MouseEvent) => void;
}) {
  const tags = precisionTags(v.precisions, variantStored(v));
  const note = deviceNote(m, v);
  return (
    <div
      onClick={onPick}
      onContextMenu={onMenu}
      data-picked={picked || undefined}
      // a variant's row (S5, M1): name, source, tags, size, its hosts' dots and the ⋯ on one line
      className={`vrow flex min-w-0 cursor-pointer flex-wrap items-center gap-2 rounded-[14px_14px_14px_6px] px-3 py-2 hover:bg-s3 ${picked ? "bg-s4 outline-1 outline-a1" : ""}`}
    >
      <button
        type="button"
        aria-pressed={picked}
        className="border-0 bg-transparent p-0 text-left text-sm font-bold"
        onClick={(e) => {
          e.stopPropagation();
          onPick();
        }}
      >
        {v.title}
      </button>
      <span className="mono truncate text-[12px] text-t2">
        {v.licence?.id ?? "no download source"}
      </span>
      {tags.map((t) => (
        <span key={t.text} className={t.q ? TAG_Q : `tag ${t.dim ? "text-t2" : ""}`}>
          {t.text}
        </span>
      ))}
      {sharesText(m, v).map((s) => (
        <span key={s} className={TAG_SH}>
          {s}
        </span>
      ))}
      {tags[1]?.q ? (
        <Info>
          Stored in {tags[0].text}. It is quantized to{" "}
          {v.precisions.filter((p) => p !== tags[0].text).join(" or ")} while loading, with no
          second copy on disk.
        </Info>
      ) : tags[1] ? (
        <Info>This variant is stored already quantized, so it loads as it is.</Info>
      ) : (
        <Info>This variant loads as it is stored.</Info>
      )}
      <div className="grow" />
      {note && (
        <span className="flex shrink-0 items-center text-[12px] text-t2">
          {note}
          <Info>
            {note === "Mac only"
              ? "This variant runs only on Apple silicon hosts."
              : "This variant runs only on NVIDIA (CUDA) hosts."}
          </Info>
        </span>
      )}
      <span className="mono text-meta">{bytesText(variantBytes(v))}</span>
      {v.hosts.map((h) => (
        <HostChip key={h.host} list={list} h={h} label={`${v.title} on ${h.host}`} />
      ))}
      {onMenu && (
        <button
          type="button"
          className="mo"
          aria-label={`More for ${v.title}`}
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e);
          }}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}

const STATE_WORD: Record<VariantHost["state"], string> = {
  present: "present",
  downloading: "downloading",
  missing: "missing",
  partial: "partial",
  mismatch: "hash mismatch",
  unplugged: "not connected",
};

/** The presence dot of one state. */
function Dot({ state }: { state: VariantHost["state"] }) {
  const cls = {
    present: "bg-a1",
    downloading: "bg-a2",
    missing: "shadow-[inset_0_0_0_1.5px_var(--t2)]",
    partial:
      "bg-[linear-gradient(90deg,var(--a1)_50%,transparent_50%)] shadow-[inset_0_0_0_1.5px_var(--a1)]",
    mismatch: "bg-bad",
    unplugged: "shadow-[inset_0_0_0_1.5px_var(--t2)]", // API 1.78: only on a folder not connected
  }[state];
  // no legend (S5): the dot says its state on hover
  return <span title={STATE_WORD[state]} className={`size-2 shrink-0 rounded-full ${cls}`} />;
}

/** A host chip's folder tag (frame 1): `Mac`, `T9`. */
function DiskTag({ name }: { name: string }) {
  return (
    <span
      title="Loaded from this folder"
      className="mono rounded-md bg-s4 px-1.5 text-[11px] leading-4 font-medium text-t1"
    >
      {name}
    </span>
  );
}

function HostChip({ list, h, label }: { list: List | null; h: VariantHost; label: string }) {
  const name = useHostLabel()(h.host);
  const chip =
    "inline-flex min-w-0 items-center gap-1.5 rounded-full bg-s1 px-2.5 py-1 text-[12px]";
  if (h.state === "downloading") {
    const p = percent(h.job);
    return (
      <span className={`${chip} flex-col items-stretch gap-1 rounded-[14px] py-1.5`}>
        <span className="flex items-center gap-1.5">
          <Dot state="downloading" />
          {name}
          <span className="mono ml-auto pl-2 text-[12px]">{p == null ? "queued" : `${p}%`}</span>
        </span>
        <span
          role="progressbar"
          aria-label={label}
          aria-valuenow={p ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          className="block h-1 overflow-hidden rounded-[2px] bg-inset"
        >
          <span className="block h-full bg-a2" style={{ width: `${p ?? 0}%` }} />
        </span>
      </span>
    );
  }
  const { tag, note } = list ? copyNote(list, h) : { tag: null, note: null };
  if (h.state === "unplugged")
    return (
      <span
        className={`${chip} bg-transparent text-t2 shadow-[inset_0_0_0_1px_var(--ln)]`}
        title={
          note
            ? `Its only copy is on ${note.replace(/ not connected$/, "")}, which is unplugged`
            : "unplugged"
        }
      >
        <Dot state="unplugged" />
        {name}
        {note && ` · ${note}`}
      </span>
    );
  return (
    <span
      className={`${chip} ${h.state === "present" ? "" : h.state === "mismatch" ? "text-bad" : "text-t2"}`}
      title={stateText(h) + (h.mismatch?.length ? `: ${h.mismatch.join(", ")}` : "")}
    >
      <Dot state={h.state} />
      {name}
      {h.state === "partial" || h.state === "mismatch" ? (
        <span className="mono text-[11px]">{h.state === "partial" ? "partial" : "mismatch"}</span>
      ) : null}
      {tag && <DiskTag name={tag} />}
      {note && <span className="text-[11px] text-t2">{note}</span>}
    </span>
  );
}

/** The selected variant: its folder, components, per-host state, and the admin's Download and Delete. */
function VariantPanel({
  list,
  m,
  v,
  admin,
  host,
  jobs,
  onChanged,
  aim,
  bind,
  ask,
  onMenu,
  onTurn,
}: {
  list: List;
  m: Model;
  v: Variant;
  admin: boolean;
  /** M18: the panel's On switch (the whole model, for the caller) */
  onTurn?: (off: boolean) => void;
  host: string;
  jobs: S<"ModelJob">[];
  onChanged: () => void;
  /** the panel's ⋯: the variant's menu (the row's) */
  onMenu?: (e: React.MouseEvent) => void;
  /** a right-click item's dialog to open (the card's menu): each new one opens once */
  ask?: Ask | null;
  /** the target host the assistant opened the row on */
  aim?: string;
  bind?: (r: Row | null) => void;
}) {
  const targets = list.hosts.map((h) => h.host);
  const [target, setTarget] = useState(firstTarget(list, v, aim ?? "", host));
  const [dialog, setDialog] = useState<"download" | "delete" | "licence" | null>(null);
  // the assistant's Download: this row's own dialog, resolved with its job when it closes
  const dl = useDialogWait<S<"ModelJob">>();
  const closeDownload = () => {
    setDialog(null);
    dl.closed();
  };
  useEffect(() => {
    bind?.({
      m,
      v,
      target,
      download: () => {
        const p = dl.wait();
        setDialog("download");
        return p;
      },
    });
    return () => bind?.(null);
  });
  const [notice, setNotice] = useState<{ job: string; text: string } | null>(null);
  const [error, setError] = useState("");
  const shown = host || target;
  const on = v.hosts.find((h) => h.host === shown);
  const onTarget = v.hosts.find((h) => h.host === target);
  const last = jobs.find(
    (j) => j.host === target && j.model === m.id && !j.addon && (j.variant ?? v.id) === v.id,
  );
  const plan = downloadPlan(list, v, target);
  const [asked, setAsked] = useState(ask);
  if (ask !== asked) {
    setAsked(ask);
    if (ask) setDialog(ask.d);
  }

  async function cancel(id: string) {
    try {
      await ok(
        api.POST("/v1/studio/admin/model-jobs/{job_id}/cancel", {
          params: { path: { job_id: id } },
        }),
      );
      setError("");
      onChanged();
    } catch (e) {
      setError(message(e));
    }
  }
  // M1: the panel's foot by the state on the target host (downloading, failed, present, missing)
  const job = onTarget?.state === "downloading" ? onTarget.job : null;
  const pct = percent(job ?? null);
  const failed = last?.state === "failed" && last.failure ? last : null;
  const copies = on && (on.copies?.length ?? 0) > 1 ? on.copies! : [];
  return (
    <aside
      aria-label="Selected model"
      className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-[18px] px-[18px] pt-4 pb-6 md:ml-0"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-auto truncate font-display text-base leading-5 font-bold">
            {m.title} · {v.title}
          </h2>
          {m.off && <span className="tag off-tag">Off</span>}
          {onMenu && (
            <button
              type="button"
              aria-label={`More for ${m.title} · ${v.title}`}
              className="grid size-7 shrink-0 place-items-center rounded-full text-t2 hover:bg-s3"
              onClick={onMenu}
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
          )}
        </div>
        <span className="mono text-[12px] break-all text-t2">{folderOf(list, v, shown)}</span>
      </div>
      {onTurn && (
        <div className="flex items-center justify-between gap-2.5 text-[13px] font-medium">
          On
          <Switch on={!m.off} label="On" onClick={() => onTurn(!m.off)} />
        </div>
      )}
      {on && (
        <span className="flex items-center gap-2 text-[13px]" title={on.mismatch?.join(", ")}>
          <Dot state={on.state} />
          {[shown, hostText(list, on), on.state === "present" && bytesText(on.bytes)]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      {!v.hosts.length && <p className="m-0 text-[13px] text-t2">No host has an env for it.</p>}

      <div className="flex flex-col gap-2">
        <h3 className="heading">Components</h3>
        {v.components.map((c) => {
          const separate = on?.separate?.includes(c.component);
          const tags = precisionTags(c.precisions, c.stored)
            .filter((t) => !t.dim)
            .map((t) => t.text);
          return (
            <div key={c.component} className="flex justify-between gap-2.5 text-[13px]">
              <span className="font-semibold">{c.component}</span>
              <span className="mono min-w-0 text-right text-[12px] text-t2">
                {[
                  ...tags,
                  bytesText(c.bytes) || "–",
                  c.from_variant !== v.id &&
                    !separate &&
                    `shared with ${titleOf(m, c.from_variant)}`,
                  separate && "own copy",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
          );
        })}
        <div className="mt-2 flex justify-between gap-2.5 text-[13px]">
          <span>On disk</span>
          <span className="mono text-[12px] text-t2">{bytesText(on?.bytes) || "–"}</span>
        </div>
        {plan.licence && (
          <div className="flex justify-between gap-2.5 text-[13px]">
            <span>Licence</span>
            <button type="button" className="lk" onClick={() => setDialog("licence")}>
              {plan.licence.title} ›
            </button>
          </div>
        )}
      </div>

      {copies.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="heading">Copies on {shown}</h3>
          {copies.map((c) => {
            const f = folderById(list, shown, c.folder);
            const n = foldersOf(list, shown).findIndex((x) => x.id === c.folder) + 1;
            const word = copyWord(c, on?.folder);
            return (
              <div
                key={c.folder}
                className="flex items-center gap-2 text-[13px]"
                title={f && v.dir ? `${f.root.replace(/\/$/, "")}/${v.dir}` : undefined}
              >
                <span className="inline-grid size-5 place-items-center rounded-full bg-s4 text-[11px] font-semibold">
                  {n}
                </span>
                <span className="flex-auto">{f?.name ?? c.folder}</span>
                {word === "used" ? (
                  <span className="tag">used</span>
                ) : (
                  <span className="mono text-[12px] text-t2">{word}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {admin && (
        <div className="mt-auto flex flex-col gap-2.5">
          {!host && targets.length > 1 && (
            <label className="flex items-center justify-between gap-2 text-[13px]">
              Target host
              <select
                id="m-target"
                className="in h-9 w-auto"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              >
                {targets.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
          {job && (
            <div className="flex flex-col gap-1">
              <span className="block h-1.5 overflow-hidden rounded-[3px] bg-s5">
                <span className="block h-full bg-a2" style={{ width: `${pct ?? 0}%` }} />
              </span>
              <span className="mono flex justify-between text-[12px] text-t2">
                <span>{pct == null ? "queued" : `${pct}%`}</span>
                <span>{bytesText(job.total_bytes)}</span>
              </span>
            </div>
          )}
          {failed && (
            <p role="status" className="m-0 text-[12px] text-bad">
              Last {failed.kind === "download" ? "download" : "delete"} failed:{" "}
              {failed.failure!.detail}
            </p>
          )}
          {notice && jobOpen(jobs, notice.job) && (
            <p role="status" className="m-0 text-[12px] text-t2">
              {notice.text}
            </p>
          )}
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex items-center gap-3">
            {job ? (
              <button
                type="button"
                className="chip h-key flex-auto justify-center"
                onClick={() => void cancel(job.id)}
              >
                Cancel download
              </button>
            ) : onTarget?.state === "present" ? (
              <button
                type="button"
                className="chip h-key flex-auto justify-center"
                disabled={!!revealOff(target)}
                title={revealOff(target) ?? undefined}
                onClick={() => reveal(folderOf(list, v, target))}
              >
                Show in Finder
              </button>
            ) : (
              <button
                type="button"
                className="key h-key flex-auto text-sm"
                disabled={!!plan.blocked}
                title={plan.blocked ?? undefined}
                onClick={() => setDialog("download")}
              >
                Download
              </button>
            )}
            {!job && (
              <button
                type="button"
                className="lk text-[13px] text-bad disabled:opacity-50"
                disabled={!canDelete(v, target)}
                onClick={() => setDialog("delete")}
              >
                Delete…
              </button>
            )}
          </div>
        </div>
      )}
      {plan.licence && dialog === "licence" && (
        <LicenceDialog licence={plan.licence} onClose={() => setDialog(null)} />
      )}
      {dialog === "download" && (
        <DownloadDialog
          list={list}
          m={m}
          v={v}
          host={target}
          onClose={closeDownload}
          onDone={(j) => {
            dl.saved(j);
            closeDownload();
            setNotice({ job: j.id, text: `Download queued on ${j.host}.` });
            onChanged();
          }}
        />
      )}
      <Modal
        open={dialog === "delete"}
        onClose={() => setDialog(null)}
        title={`Delete ${m.title} · ${v.title} from ${target}?`}
        width="w-[min(94vw,440px)]"
      >
        <DeleteDialog
          list={list}
          m={m}
          v={v}
          host={target}
          folder={folderOf(list, v, target)}
          onClose={() => setDialog(null)}
          onDone={(j) => {
            setDialog(null);
            setNotice({
              job: j.id,
              text:
                `Delete queued on ${j.host}.` +
                (j.keeps.length
                  ? ` Kept: ${j.keeps.map((k) => `${k.component} (for ${k.for.map((f) => titleOf(m, f)).join(", ")})`).join(", ")}.`
                  : ""),
            });
            onChanged();
          }}
        />
      </Modal>
    </aside>
  );
}

const ROW = "flex justify-between gap-2.5 text-[13px]";
const VAL = "mono min-w-0 text-right text-[12px] break-all text-t2";

/** docs/mock/ModelDownload.dc.html: where it goes, its size, the licence text with an explicit accept, the gated note. */
function DownloadDialog({
  list,
  m,
  v,
  host,
  onClose,
  onDone,
}: {
  list: List;
  m: Model;
  /** a variant, or an optional add-on (its `component`) */
  v: Variant | Addon;
  host: string;
  onClose: () => void;
  onDone: (j: S<"ModelJob">) => void;
}) {
  const plan = downloadPlan(list, v, host);
  // frame 4: a Folder pick on a host with more than one
  const pickable = downloadFolders(list, host);
  const many = pickable.folders.length > 1;
  const [folder, setFolder] = useState(pickable.pick);
  const into = folderById(list, host, folder);
  const free = many ? into?.free_bytes : list.hosts.find((h) => h.host === host)?.free_bytes;
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    setBusy(true);
    try {
      onDone(
        await ok(
          api.POST("/v1/studio/admin/models/{model}/download", {
            params: { path: { model: m.id } },
            body: {
              host,
              ...("component" in v ? { addon: v.component } : { variant: v.id }),
              ...(plan.mustAccept && { accept_licence: accepted }),
              ...(many && folder && { folder }),
            },
          }),
        ),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const [reading, setReading] = useState(false);
  const title = `Download ${m.title} · ${"component" in v ? (v as Addon).title : (v as Variant).title}`;
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width="w-[min(94vw,560px)]"
      foot={{
        status: plan.mustAccept && (
          <label className="flex items-center gap-2 font-sans text-[13px] text-t1">
            <input
              type="checkbox"
              className="accent-[var(--a1)]"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            Accept licence
            {plan.gatedNote && <span className="tag">Gated</span>}
          </label>
        ),
        actions: (
          <button
            type="button"
            className="key h-key px-5"
            disabled={busy || (plan.mustAccept && !accepted)}
            onClick={() => void start()}
          >
            Download
          </button>
        ),
      }}
    >
      <div className="flex flex-col gap-3.5">
        <span className="mono text-[12px]">
          {[
            host,
            bytesText(v.download_bytes) || "size unknown",
            free != null && `${bytesText(free)} free`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {many && (
          <div className="flex flex-col gap-1.5">
            <h3 className="heading">Folder</h3>
            <div role="radiogroup" aria-label="Folder" className="flex flex-wrap gap-1.5">
              {pickable.folders.map((f) => (
                <FolderChip
                  key={f.id}
                  name="download-folder"
                  label={f.name}
                  checked={folder === f.id}
                  off={!(f.connected && f.writable)}
                  onPick={() => setFolder(f.id)}
                  tag={f.downloads ? "Downloads" : undefined}
                  end={!f.connected ? "Not connected" : !f.writable ? "Read-only" : ""}
                />
              ))}
            </div>
          </div>
        )}
        <span className="mono text-[12px] break-all text-t2">
          {many && into && v.dir
            ? `${into.root.replace(/\/$/, "")}/${v.dir}`
            : folderOf(list, v, host)}
        </span>
        {plan.licence && (
          <div className="flex items-center justify-between gap-2.5 rounded-field bg-s2 px-3 py-2.5 text-[13px]">
            <span>Licence</span>
            <button type="button" className="lk" onClick={() => setReading(true)}>
              {plan.licence.title} ›
            </button>
          </div>
        )}
        {plan.gatedNote && (
          <span className="flex items-center gap-2 text-[13px]">
            <span className="tag shrink-0">Gated</span>
            {plan.gatedNote}
          </span>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
      {plan.licence && reading && (
        <LicenceDialog
          licence={plan.licence}
          onClose={() => setReading(false)}
          onAccept={
            plan.mustAccept
              ? () => {
                  setAccepted(true);
                  setReading(false);
                }
              : undefined
          }
        />
      )}
    </Modal>
  );
}

/** M6: a licence's text, its source with Copy; from Download, Accept ticks its box. */
function LicenceDialog({
  licence,
  onClose,
  onAccept,
}: {
  licence: { title: string; text: string; url?: string | null };
  onClose: () => void;
  onAccept?: () => void;
}) {
  const url = safeUrl(licence.url);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Licence · ${licence.title}`}
      width="w-[min(94vw,560px)]"
      foot={{
        status: licence.url && (
          <span className="flex min-w-0 items-center gap-2">
            {url ? (
              <a href={url} target="_blank" rel="noreferrer" className="truncate hover:text-t1">
                {licence.url}
              </a>
            ) : (
              <span className="truncate">{licence.url}</span>
            )}
            <button
              type="button"
              className="chip h-chip-sm font-sans"
              onClick={() => void navigator.clipboard?.writeText(licence.url!)}
            >
              Copy
            </button>
          </span>
        ),
        cancel: onAccept ? "Cancel" : "Close",
        actions: onAccept && (
          <button type="button" className="key h-key px-5" onClick={onAccept}>
            Accept
          </button>
        ),
      }}
    >
      <pre
        aria-label="Licence text"
        className="mono m-0 max-h-[50vh] overflow-auto rounded-field bg-inset px-3 py-2.5 text-[12px] leading-[18px] whitespace-pre-wrap"
      >
        {licence.text}
      </pre>
    </Modal>
  );
}

/** M5: Download's folder as a chip (✓ on the picked one). */
function FolderChip({
  name,
  label,
  checked,
  off,
  onPick,
  tag,
  end,
}: {
  name: string;
  label: string;
  checked: boolean;
  off?: boolean;
  onPick: () => void;
  tag?: string;
  end?: string;
}) {
  return (
    <label
      className={`flex min-h-chip-sm cursor-pointer items-center gap-1.5 rounded-full px-3 text-[13px] ${off ? "cursor-default text-t2 shadow-[inset_0_0_0_1px_var(--ln)]" : checked ? "bg-s4 font-semibold shadow-[inset_0_0_0_1.5px_var(--a1)]" : "bg-s3"}`}
    >
      <input
        type="radio"
        name={name}
        className="sr-only"
        checked={checked}
        disabled={off}
        onChange={onPick}
      />
      {label}
      {tag && <span>· {tag}</span>}
      {end && <span>· {end}</span>}
      {checked && <span aria-hidden>✓</span>}
    </label>
  );
}

/** A folder or copy pick (frames 4, 6): a radio row with its name, path, a tag and what it says at the end. */
function Pick({
  name,
  label,
  path,
  checked,
  off,
  onPick,
  tag,
  end,
}: {
  name: string;
  label: string;
  path?: string;
  checked: boolean;
  off?: boolean;
  onPick: () => void;
  tag?: React.ReactNode;
  end: string;
}) {
  return (
    <label
      className={`grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] ${off ? "text-t2 shadow-[inset_0_0_0_1px_var(--ln)]" : checked ? "bg-s4 shadow-[inset_0_0_0_1.5px_var(--a1)]" : "bg-s3"}`}
    >
      <input
        type="radio"
        name={name}
        className="m-0 accent-[var(--a1)]"
        checked={checked}
        disabled={off}
        onChange={onPick}
      />
      <span className="flex min-w-0 items-center gap-2">
        <b className="font-semibold">{label}</b>
        {path && <span className="mono truncate text-[12px] text-t2">{path}</span>}
        {tag}
      </span>
      <span className="mono text-[12px] text-t2">{end}</span>
    </label>
  );
}

/** Delete with confirm; the server's refusal (loaded, in use, downloading) is shown as it words it. A variant in more
 * than one folder of the host asks which copy (frame 6): each with the space it gives back and the free space after, the
 * used one marked and picked first, Both (off while a copy is unplugged). */
function DeleteDialog({
  list,
  m,
  v,
  host,
  folder,
  onClose,
  onDone,
}: {
  list: List;
  m: Model;
  v: Variant | Addon;
  host: string;
  folder: string;
  onClose: () => void;
  onDone: (j: S<"ModelJob">) => void;
}) {
  const on = v.hosts.find((h) => h.host === host);
  const copies = deleteCopies(list, on);
  const many = copies.length > 1;
  const live = copies.filter((c) => c.copy.state !== "unplugged");
  const away = copies.find((c) => c.copy.state === "unplugged");
  const [pick, setPick] = useState<string>(live[0]?.copy.folder ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const both = pick === "*";
  const picked = both ? live : live.filter((c) => c.copy.folder === pick);
  const nameOf = (c: (typeof copies)[number] | undefined) =>
    c?.folder?.name ?? c?.copy.folder ?? "";
  const title = v.title;
  async function remove() {
    setBusy(true);
    try {
      onDone(
        await ok(
          api.DELETE("/v1/studio/admin/models/{model}", {
            params: {
              path: { model: m.id },
              query: {
                host,
                ...("component" in v ? { addon: v.component } : { variant: v.id }),
                ...(many && { folder: picked.map((c) => c.copy.folder) }),
              },
            },
          }),
        ),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const sum = (cs: typeof copies) => cs.reduce((n, c) => n + (c.copy.freed_bytes ?? 0), 0);
  const rest = copies.filter((c) => !picked.includes(c));
  const after = !many
    ? ""
    : rest.length === 0
      ? `After this, ${title} is not on ${host}: it shows missing there.`
      : !picked.some((c) => c.used)
        ? `After this, ${host} still loads ${title} from ${nameOf(copies.find((c) => c.used))}.`
        : rest.every((c) => c.copy.state === "unplugged")
          ? `After this, ${title} is only on ${nameOf(rest[0])}: it shows ${nameOf(rest[0])} not connected until ${nameOf(rest[0])} is back.`
          : `After this, ${host} loads ${title} from ${nameOf(rest.find((c) => c.copy.state !== "unplugged"))}, the other copy.`;
  return (
    <>
      {many ? (
        <div className="mb-4 flex flex-col gap-3">
          <div className={ROW}>
            <span>On host</span>
            <span className={VAL}>{host}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <h3 className="heading">Copy</h3>
            <div role="radiogroup" aria-label="Copy" className="flex flex-col gap-1.5">
              {copies.map((c) => {
                const gone = c.copy.state === "unplugged";
                return (
                  <Pick
                    key={c.copy.folder}
                    name="delete-copy"
                    label={nameOf(c)}
                    path={c.folder?.root}
                    checked={pick === c.copy.folder}
                    off={gone}
                    onPick={() => setPick(c.copy.folder)}
                    tag={
                      c.used && (
                        <span className="tag" title="Loaded from here: first in the list">
                          used
                        </span>
                      )
                    }
                    end={
                      gone
                        ? "Not connected"
                        : `${bytesText(c.copy.freed_bytes)} back · ${diskText((c.folder?.free_bytes ?? 0) + (c.copy.freed_bytes ?? 0))} free`
                    }
                  />
                );
              })}
              <Pick
                name="delete-copy"
                label={copies.length === 2 ? "Both" : "All"}
                checked={both}
                off={!!away}
                onPick={() => setPick("*")}
                end={away ? `${nameOf(away)} not connected` : `${bytesText(sum(live))} back`}
              />
            </div>
          </div>
          <p className="m-0 flex items-center text-meta text-t2">
            {after}
            <Info>
              Space back counts only the files that go: shared parts another variant loads stay.
            </Info>
          </p>
        </div>
      ) : (
        // M7: one line; the folder on hover
        <p className="m-0 text-ui text-t2" title={folder || undefined}>
          {"component" in v
            ? `Frees it on ${host}. Every variant keeps working without it.`
            : `Frees it on ${host}. Shared parts stay.`}
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="danger h-key px-[18px]"
          disabled={busy || (many && !picked.length)}
          onClick={() => void remove()}
        >
          {!many
            ? "Delete"
            : both
              ? copies.length === 2
                ? "Delete both"
                : "Delete all"
              : `Delete ${nameOf(picked[0])} copy`}
        </button>
      </div>
    </>
  );
}
