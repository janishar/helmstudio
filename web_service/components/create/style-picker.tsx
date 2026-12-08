"use client";
// The code-shot style picker (alpha.11 row 18, docs/mock/CodeShotStyles.dc.html; design system CodeShot: StyleCard
// cs-sc, quick row cs-qr, StyleBrowser cs-sb; the menu on docs/mock/ContextMenus.dc.html frame 26). The Inspector's
// Style card and five quick thumbs (the chosen style, then recent ones); the card or All opens the browser: search,
// 2D/3D, Recent then each pack; focus (the arrows) rings a tile, it or hover plays its loop (never under reduced
// motion); a click or ↵ uses the focused tile and closes.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Puzzle, X } from "lucide-react";
import { useUser } from "@/components/shell";
import { settingsHref } from "@/lib/settings-tabs";
import { ErrorNote, LinkChip, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField } from "@/components/search";
import { openMenu, type Item } from "@/components/context-menu";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { styleId } from "@/lib/code";
import {
  initials,
  moveRing,
  packLabel,
  quickPicks,
  sections,
  type Dim,
  type Tile,
} from "@/lib/style-picker";

type Style = S<"CodeStyle">;
type List = S<"CodeStyleList">;
type Plugin = S<"Plugin">;

/** What a style's menu needs: who it is, whether it is the chosen one, its pack and how to act. */
export type MenuOf = {
  title: string;
  id: string;
  pack?: { name: string; title: string; on: boolean };
  /** absent: no Use (the chosen style, an off pack's) */
  use?: () => void;
  /** the browser's tiles show ↵ by Use */
  enter?: boolean;
};

/** Whether the system asks for reduced motion: loops stay still (alpha.11 row 18 review). */
const calm = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A style's thumb: the loop while `play` and it has one, else the still; the name's initials without either (a
 * failed picture falls back by its own source: a broken loop leaves the still). */
function Thumb({
  title,
  thumb,
  loop,
  play,
}: {
  title: string;
  thumb?: string;
  loop?: string;
  play?: boolean;
}) {
  const [bad, setBad] = useState<string[]>([]);
  const src = [play && !calm() ? loop : undefined, thumb]
    .map((u) => safeUrl(u))
    .find((u) => u && !bad.includes(u));
  return src ? (
    <img src={src} alt="" loading="lazy" onError={() => setBad((b) => [...b, src])} />
  ) : (
    <span className="ph">{initials(title)}</span>
  );
}

const Badge = ({ dim, cls = "" }: { dim: string; cls?: string }) => (
  <u className={`${cls} ${dim === "3d" ? "d3" : ""}`}>{dim === "3d" ? "3D" : "2D"}</u>
);

/** The menu's items (ids in contracts/tools/actions.json `create`): Use, Open guide; admins Pack › (its name, Disable
 * or Enable, Plugins). */
export function styleItems(
  m: MenuOf,
  admin: boolean,
  act: { guide: () => void; pack: (name: string, on: boolean) => void; plugins: () => void },
): Item[] {
  return [
    m.use && { id: "style.use", label: "Use", keys: m.enter ? "↵" : undefined, onPick: m.use },
    { id: "style.guide", label: "Open guide", onPick: act.guide },
    admin && m.pack && "-",
    admin &&
      m.pack && {
        label: "Pack",
        items: [
          { label: m.pack.title, heading: true },
          m.pack.on
            ? {
                id: "style.pack_disable",
                label: "Disable",
                onPick: () => act.pack(m.pack!.name, false),
              }
            : {
                id: "style.pack_enable",
                label: "Enable",
                onPick: () => act.pack(m.pack!.name, true),
              },
          { id: "style.pack_plugins", label: "Plugins", onPick: act.plugins },
        ],
      },
  ];
}

/** The menu and its acts, shared by the card, the quick thumbs and the browser's tiles. */
function useStyleMenu(reload: () => void) {
  const admin = !!useUser()?.roles.includes("admin");
  const router = useRouter();
  const [guide, setGuide] = useState<{ title: string; text?: string; error?: string } | null>(null);
  const [error, setError] = useState("");
  const open = (e: React.MouseEvent, m: MenuOf, after?: () => void) => {
    const [pack, name] = m.id.split("/");
    openMenu(e, {
      title: m.title,
      items: styleItems(m, admin, {
        guide: () => {
          setGuide({ title: m.title });
          ok(
            api.GET("/v1/studio/code/styles/{pack}/{name}/guide", {
              params: { path: { pack, name } },
            }),
          )
            .then((g) => setGuide({ title: g.title, text: g.text }))
            .catch((x) => setGuide({ title: m.title, error: message(x) }));
        },
        pack: (plugin, enabled) =>
          void ok(
            api.PUT("/v1/studio/admin/plugins/{plugin}", {
              params: { path: { plugin } },
              body: { enabled },
            }),
          )
            .then(() => (setError(""), reload(), after?.()))
            .catch((x) => setError(message(x))),
        plugins: () => router.push(settingsHref("plugins")),
      }),
    });
  };
  const dialog = (
    <Modal
      open={!!guide}
      onClose={() => setGuide(null)}
      title={guide?.title ?? ""}
      aside="Guide"
      width="w-[min(92vw,680px)]"
    >
      {guide?.error ? (
        <ErrorNote>{guide.error}</ErrorNote>
      ) : (
        <pre className="cs-gd">{guide?.text ?? "…"}</pre>
      )}
    </Modal>
  );
  return { admin, open, dialog, error };
}

/** The Inspector's Style section (frame 1): the Style card, the quick thumbs and All N; the browser once opened. */
export function StylePicker({
  list,
  error,
  reload,
  chosen,
  offStyle,
  onUse,
}: {
  /** GET /v1/studio/code/styles; null while loading */
  list: List | null;
  /** why it didn't load */
  error: string;
  reload: () => void;
  /** the chosen style (on) */
  chosen?: Style;
  /** the chosen style when its pack is off now (frame 5): the card faded, "Style is off" */
  offStyle?: Style;
  onUse: (s: Style) => void;
}) {
  const [open, setOpen] = useState(false);
  const card = useRef<HTMLButtonElement>(null);
  const menu = useStyleMenu(reload);
  const shown = chosen ?? offStyle;
  // closing returns focus to the Style card (a pick, Esc, × or the backdrop)
  const shut = () => {
    setOpen(false);
    requestAnimationFrame(() => card.current?.focus());
  };
  const quick = list ? quickPicks(list.styles, chosen, list.recent) : [];
  const menuOf = (s: Style): MenuOf => {
    const p = list?.packs.find((x) => x.name === s.pack);
    return {
      title: s.title,
      id: styleId(s),
      pack: {
        name: s.pack,
        title: p ? packLabel(p) : s.pack,
        on: !!p,
      },
      ...(s !== chosen && list?.styles.includes(s) && { use: () => onUse(s) }),
    };
  };
  return (
    <section className="flex flex-col gap-2" aria-label="Style">
      <h2 className="heading">Style</h2>
      {shown ? (
        <button
          ref={card}
          type="button"
          className={`cs-sc ${chosen ? "" : "gone"}`}
          aria-haspopup="dialog"
          aria-label={`Style: ${shown.title}`}
          onClick={() => setOpen(true)}
          onContextMenu={(e) => menu.open(e, menuOf(shown))}
        >
          <i>
            <Thumb title={shown.title} thumb={shown.thumb_url} />
          </i>
          <span className="tx">
            <span className="nm">
              {shown.title}
              <Badge dim={shown.dim} cls="dm" />
            </span>
            <span className="fr">{shown.for}</span>
          </span>
          <ChevronDown size={16} aria-hidden />
        </button>
      ) : list && !list.styles.length ? (
        // CD14 "Style · none": one line, Plugins › for an admin
        <p className="m-0 flex items-center gap-2 text-ui">
          <span className="text-t2">No styles</span>
          {menu.admin && (
            <Link className="lk" href={settingsHref("plugins")}>
              Plugins ›
            </Link>
          )}
        </p>
      ) : (
        !error && (
          <div className="cs-sc sk" aria-hidden>
            <i />
          </div>
        )
      )}
      {offStyle && !chosen && (
        <ErrorNote>
          Style is off
          {menu.admin && (
            <LinkChip className="ml-auto" href={settingsHref("plugins")} icon={Puzzle}>
              Plugins
            </LinkChip>
          )}
        </ErrorNote>
      )}
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {menu.error && <ErrorNote>{menu.error}</ErrorNote>}
      {list && list.styles.length > 0 && (
        <div className="cs-qr" role="group" aria-label="Quick styles">
          {quick.map((s) => (
            <button
              key={styleId(s)}
              type="button"
              className="q"
              aria-pressed={s === chosen}
              aria-label={s.title}
              title={s.title}
              onClick={() => s !== chosen && onUse(s)}
              onContextMenu={(e) => menu.open(e, menuOf(s))}
            >
              <Thumb title={s.title} thumb={s.thumb_url} />
            </button>
          ))}
          <button
            type="button"
            className="all"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            All {list.styles.length}
          </button>
        </div>
      )}
      {open && (
        <StyleBrowser
          list={list}
          error={error}
          reload={reload}
          chosen={chosen}
          menu={menu}
          onUse={(s) => {
            if (s !== chosen) onUse(s);
            shut();
          }}
          onClose={shut}
        />
      )}
      {menu.dialog}
    </section>
  );
}

/** The style browser (frames 2-4): a modal dialog up to 1080 × 720; only the grid pane scrolls. */
function StyleBrowser({
  list,
  error,
  reload,
  chosen,
  menu,
  onUse,
  onClose,
}: {
  list: List | null;
  error: string;
  reload: () => void;
  chosen?: Style;
  menu: ReturnType<typeof useStyleMenu>;
  onUse: (s: Style) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  const [dim, setDim] = useState<Dim>("all");
  const [ring, setRing] = useState<string | null>(null);
  // hover only plays a tile's loop; the ring (the one ↵ uses) follows focus
  const [hover, setHover] = useState<string | null>(null);
  // a new search or filter rings its first result
  const search = (v: string) => (setQ(v), setRing(null));
  const filter = (d: Dim) => (setDim(d), setRing(null));
  // admins also see the packs that are off or can't be read (the Plugins page's rows)
  const [extra, setExtra] = useState<Plugin[]>([]);
  const loadExtra = useCallback(() => {
    if (!menu.admin) return;
    ok(api.GET("/v1/studio/admin/plugins"))
      .then((r) => setExtra(r.plugins))
      .catch(() => setExtra([]));
  }, [menu.admin]);
  useEffect(loadExtra, [loadExtra]);
  const secs = useMemo(() => (list ? sections(list, extra, q, dim) : []), [list, extra, q, dim]);
  const tiles = secs.flatMap((s) => s.tiles);
  const filtering = !!q.trim() || dim !== "all";
  // the ringed tile (focus, the arrows): opens on the chosen style in its pack; the first on a search
  const first = filtering
    ? tiles[0]?.key
    : tiles.find((t) => t.style === chosen && !t.key.startsWith("recent:"))?.key;
  const ringed = tiles.some((t) => t.key === ring) ? ring : (first ?? null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  // once the styles are in: the ringed tile focused and in view
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || !list || !ringed) return;
    focused.current = true;
    const el = pane.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(ringed)}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  }, [list, ringed]);

  const tileEls = () => [...(pane.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
  const go = (key: string | undefined) => {
    if (!key) return;
    setRing(key);
    const el = pane.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  };
  const use = (t: Tile | undefined) => t?.style && onUse(t.style);
  return (
    <dialog
      ref={ref}
      aria-label="Styles"
      className="cs-sb"
      onClose={onClose}
      // Esc: an open menu first (its own), then the search, then the browser
      onCancel={(e) => {
        if (!q) return;
        e.preventDefault();
        search("");
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close(); // the backdrop
      }}
    >
      <div className="bar">
        <SearchField
          value={q}
          onChange={search}
          label="Search styles"
          onMove={(by) => by === 1 && go(tiles[0]?.key)}
          onClose={() => ref.current?.close()}
          className="grow"
        />
        <div className="seg" role="group" aria-label="Dimension">
          {(["all", "2d", "3d"] as const).map((d) => (
            <button key={d} type="button" aria-pressed={dim === d} onClick={() => filter(d)}>
              {d === "all" ? "All" : d.toUpperCase()}
            </button>
          ))}
        </div>
        <button type="button" className="x" aria-label="Close" onClick={() => ref.current?.close()}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <div
        ref={pane}
        className="pane"
        onKeyDown={(e) => {
          if (e.key === "Escape" && q) {
            e.preventDefault(); // Esc: the search first, then the browser
            search("");
          } else if (e.key === "Enter") {
            const t = tiles.find((x) => x.key === (e.target as HTMLElement).dataset.key);
            if (!t) return;
            e.preventDefault();
            use(t);
          } else if (/^Arrow(Up|Down|Left|Right)$/.test(e.key)) {
            e.preventDefault();
            const els = tileEls();
            const i = els.findIndex((el) => el.dataset.key === ringed);
            const k = moveRing(
              els.map((el) => el.getBoundingClientRect()),
              i,
              e.key as "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
            );
            go(els[k]?.dataset.key);
          }
        }}
      >
        {!list && error ? (
          <ErrorNote onRetry={reload}>{error}</ErrorNote>
        ) : !list ? (
          <div className="sg" aria-busy>
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="cs-st sk" aria-hidden>
                <i />
                <b />
                <small />
              </div>
            ))}
          </div>
        ) : filtering && !tiles.length ? (
          <NoMatch
            what="styles"
            onClear={() => {
              search("");
              filter("all");
            }}
          />
        ) : (
          <>
            {secs.map((s) => (
              <section key={s.key} aria-label={s.label} className="flex flex-col gap-2">
                <h3 className={`sh ${s.tag === "can't read" ? "bad" : ""}`}>
                  {s.label}
                  {s.tag && (
                    <span className={`tag ${s.tag === "can't read" ? "bad" : ""}`}>{s.tag}</span>
                  )}
                  <span className="grow" />
                  {!s.problem && <span className="mono">{s.tiles.length}</span>}
                </h3>
                {s.problem !== undefined ? (
                  <ErrorNote>
                    {s.problem}
                    <Link className="chip ml-auto h-7 text-t1" href={settingsHref("plugins")}>
                      Plugins
                    </Link>
                  </ErrorNote>
                ) : (
                  <div className="sg">
                    {s.tiles.map((t) => (
                      <button
                        key={t.key}
                        data-key={t.key}
                        type="button"
                        tabIndex={t.key === ringed ? 0 : -1}
                        className={`cs-st ${t.key === ringed ? "rg" : ""} ${t.style ? "" : "off"}`}
                        aria-pressed={!!chosen && t.style === chosen}
                        aria-disabled={!t.style || undefined}
                        title={t.style ? t.for : "Pack is off"}
                        onMouseEnter={() => setHover(t.key)}
                        onMouseLeave={() => setHover(null)}
                        onFocus={() => setRing(t.key)}
                        onClick={() => use(t)}
                        onContextMenu={(e) =>
                          menu.open(
                            e,
                            {
                              title: t.title,
                              id: t.id,
                              pack: s.pack,
                              enter: true,
                              ...(t.style && t.style !== chosen && { use: () => use(t) }),
                            },
                            loadExtra,
                          )
                        }
                      >
                        <i>
                          <Thumb
                            title={t.title}
                            thumb={t.thumb}
                            loop={t.loop}
                            play={t.key === (hover ?? ringed)}
                          />
                          <u className={t.dim === "3d" ? "d3" : ""}>
                            {t.dim === "3d" ? "3D" : "2D"}
                          </u>
                          {t.key === (hover ?? ringed) && t.loop && !calm() && (
                            <span className="pb" aria-hidden />
                          )}
                        </i>
                        <b>
                          <Marked text={t.title} q={q} />
                        </b>
                        <small>
                          <Marked text={t.for} q={q} />
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            ))}
            {menu.admin && !filtering && (
              <div className="sg">
                <Link
                  className="cs-st more"
                  href={settingsHref("plugins")}
                  title="Settings › Plugins"
                >
                  <i>+ Styles</i>
                  <b>&nbsp;</b>
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
