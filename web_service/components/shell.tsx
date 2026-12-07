"use client";
// The frame of every signed-in page: the floating dock on the left, the page beside it.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, use, useEffect, useRef, useState } from "react";
import {
  Blocks,
  Bot,
  Boxes,
  Clapperboard,
  Images,
  Settings,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  Workflow,
} from "lucide-react";
import {
  AssistantDrawer,
  shortcut,
  useAssistant,
  type AssistantApi,
} from "@/components/assistant/assistant";
import { ToolsContext } from "@/components/assistant/tools";
import { openMenu } from "@/components/context-menu";
import { MarkPaths } from "@/components/kit";
import { Banner, StatusLogo } from "@/components/status";
import { TakeDialogs } from "@/components/take/dialogs";
import { ApiError, api, ok, type S } from "@/lib/api";

/** The signed-in user (null when auth can't be reached). */
const UserContext = createContext<S<"User"> | null>(null);
/** The signed-in user, for client components under the shell. */
export const useUser = () => use(UserContext);
/** The drawer's state (plan 32: the Assistant page opens it after Save). */
const AssistantContext = createContext<AssistantApi | null>(null);
export const useAssistantApi = () => use(AssistantContext);

/** Dock items: route, label, glyph and the tile's gradient. Hub and System follow for admins (plan 33), as a group. */
const ITEMS = [
  { href: "/", label: "Create", Icon: Sparkles, tile: "linear-gradient(155deg,#a393ff,#4a2fe0)" },
  // plan 39: lanes in time, right after Create (owner, 2026-11-27)
  {
    href: "/magic",
    label: "Magic",
    Icon: WandSparkles,
    tile: "linear-gradient(155deg,#f2a8ff,#8a3fd6)",
  },
  {
    href: "/gallery",
    label: "Gallery",
    Icon: Images,
    tile: "linear-gradient(155deg,#ffb07a,#e0457a)",
  },
  {
    href: "/timeline",
    label: "Timeline",
    Icon: Clapperboard,
    tile: "linear-gradient(155deg,#ffe07a,#f08a1c)",
  },
  {
    href: "/pipelines",
    label: "Pipelines",
    Icon: Workflow,
    tile: "linear-gradient(155deg,#6cc4ff,#1f5fe0)",
  },
  {
    href: "/models",
    label: "Models",
    Icon: Boxes,
    tile: "linear-gradient(155deg,#7af5d6,#12967f)",
  },
];
/** plan 33 37.9: everything AI (Hub) and the deployment (System), admins only. Plan 62 P1 (RedesignHubSystem S1):
 * they leave the rail; until P5 moves their pages into Settings, an admin's Settings gear opens a menu with them */
const ADMIN_ITEMS = [
  { href: "/hub", label: "Hub", Icon: Blocks, tile: "linear-gradient(155deg,#d8f58c,#3c9a2e)" },
  {
    href: "/system",
    label: "System",
    Icon: ShieldCheck,
    tile: "linear-gradient(155deg,#c9ced9,#5b6478)",
  },
];
const SETTINGS = {
  href: "/settings",
  label: "Settings",
  Icon: Settings,
  tile: "linear-gradient(155deg,#a7b0c2,#4b5468)",
};
type Item = (typeof ITEMS)[number];

/** One page in the dock: the current one on an s3 pill (RedesignShell 3.1); `badge` a count on its tile. */
function DockLink({
  it: { href, label, Icon, tile },
  path,
  badge,
}: {
  it: Item;
  path: string;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      aria-current={isCurrent(href, path) ? "page" : undefined}
      className="dock-item flex h-16 w-[58px] shrink-0 flex-col md:h-14 items-center justify-center gap-[5px] rounded-2xl text-[11px] font-medium text-t2 aria-[current]:text-t1"
    >
      <span className="tile relative" style={{ "--tile": tile } as React.CSSProperties}>
        <Icon size={18} strokeWidth={1.75} aria-hidden />
        {!!badge && (
          <span className="rail-badge" aria-label={`${badge} running`}>
            {badge > 9 ? "9+" : badge}
          </span>
        )}
      </span>
      {label}
    </Link>
  );
}

/** The rail's foot: Settings. An admin's opens the shared menu with Hub and System too (the current page ticked)
 * until P5 folds them into Settings; anyone else's is a plain link. */
function SettingsGear({ admin, path }: { admin: boolean; path: string }) {
  const router = useRouter();
  if (!admin) return <DockLink it={SETTINGS} path={path} />;
  const all = [SETTINGS, ...ADMIN_ITEMS];
  const here = all.some((it) => isCurrent(it.href, path));
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-current={here ? "page" : undefined}
      onClick={(e) =>
        openMenu(e, {
          title: "Settings",
          beside: true,
          items: all.map((it) => ({
            label: it.label,
            icon: it.Icon,
            checked: isCurrent(it.href, path),
            onPick: () => router.push(it.href),
          })),
        })
      }
      className="dock-item flex h-16 w-[58px] shrink-0 flex-col md:h-14 items-center justify-center gap-[5px] rounded-2xl text-[11px] font-medium text-t2 aria-[current]:text-t1"
    >
      <span className="tile" style={{ "--tile": SETTINGS.tile } as React.CSSProperties}>
        <Settings size={18} strokeWidth={1.75} aria-hidden />
      </span>
      Settings
    </button>
  );
}

/** Queued and running batches, for the Pipelines badge (open point 18 a): asked every 20 s while the tab shows. */
function useRunningBatches(on: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const ask = () => {
      if (document.hidden) return;
      api
        .GET("/v1/studio/batches", {
          params: { query: { state: ["queued", "running"], limit: 10 } },
        })
        .then((r) => live && setN(r.data?.batches?.length ?? 0))
        .catch(() => {});
    };
    ask();
    const t = setInterval(ask, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [on]);
  return n;
}

/** True when `path` is the item's page or below it ("/" only matches itself). */
export const isCurrent = (href: string, path: string) =>
  href === "/" ? path === "/" : path === href || path.startsWith(href + "/");

/** The user the layout loaded; when it could not (auth restarting), /auth/me is asked again at 1, 2, 4, 8 and 16 s
 * (about 30 s in all) until it answers. A 401 goes to /signin (`ok`). */
export function useMe(user: S<"User"> | null): S<"User"> | null {
  const [late, setLate] = useState<S<"User"> | null>(null);
  useEffect(() => {
    if (user) return;
    let wait = 1000;
    let timer: ReturnType<typeof setTimeout>;
    const ask = () =>
      ok(api.GET("/auth/me")).then(setLate, (e) => {
        if (!(e instanceof ApiError && e.status === 401) && (wait *= 2) <= 16000)
          timer = setTimeout(ask, wait);
      });
    timer = setTimeout(ask, wait);
    return () => {
      clearTimeout(timer);
      wait = Infinity; // a failure after unmount asks no more
    };
  }, [user]);
  return user ?? late;
}

/** Frame around every signed-in page. The layout renders it with no user when /auth/me failed (auth restarting): it
 * asks again for about 30 s, so the admin items appear without a reload. */
export function AppShell({
  user,
  children,
}: {
  user: S<"User"> | null;
  children: React.ReactNode;
}) {
  const path = usePathname();
  const me = useMe(user);
  const admin = !!me?.roles.includes("admin");
  const a = useAssistant(me);
  const { reg } = a;
  const running = useRunningBatches(!!me);
  useEffect(() => {
    reg.setPath(path);
  }, [reg, path]);
  const nav = useRef<HTMLElement>(null);
  // the cats (plan 30): a double-click on the logo; their chunk loads on the first one; they leave with Create
  const cats = useRef<typeof import("@/components/cats")>(null);
  useEffect(() => {
    if (path !== "/") cats.current?.stop();
  }, [path]);
  useEffect(() => {
    // a phone's dock is a bar that scrolls sideways: keep the current item in view, again once the Assistant item
    // arrives and pushes it along
    nav.current
      ?.querySelector("[aria-current=page]")
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [path, a.ready]);
  return (
    <UserContext value={me}>
      <AssistantContext value={a}>
        <ToolsContext value={reg}>
          <div
            className="flex min-h-dvh flex-col md:h-dvh md:flex-row md:overflow-clip"
            // only while docked: a floating drawer leaves the page its full width (plan 36 §40)
            data-drawer={(a.ready && a.open && !a.floating) || undefined}
          >
            {/* the rail (md+): the logo in its own panel, 14 px above the menu, Setup at the menu panel's foot; a phone's bar has no logo. A window too short
                for every item scrolls the whole rail, logo and menu (owner, 2026-11-25: "make it scoll insted") */}
            <div className="rail-wrap contents md:z-10 md:flex md:shrink-0 md:flex-col md:gap-3.5">
              <div className="rail-logo panel hidden w-[76px] justify-center rounded-[30px] px-1 py-3.5 md:flex">
                {/* the logo carries the studio's state: a dot and its popover while something is down */}
                <StatusLogo admin={admin}>
                  {(word) => (
                    <Link
                      href="/"
                      aria-label={word ? `helmstudio · ${word}` : "helmstudio, home (Create)"}
                      title={word ? `helmstudio · ${word}` : "helmstudio"}
                      aria-haspopup={word ? "dialog" : undefined}
                      // something down: a click opens the status popover; else on Create a click is a no-op, so a double-click never
                      // navigates twice
                      onClick={(e) => {
                        if (word) {
                          e.preventDefault();
                          document.getElementById("status")?.togglePopover?.(true);
                        } else if (path === "/") e.preventDefault();
                      }}
                      onDoubleClick={() =>
                        void import("@/components/cats").then((m) => (cats.current = m).play())
                      }
                      className="tile text-on1"
                      style={
                        {
                          "--tile": "linear-gradient(155deg, var(--a1), var(--a2))",
                          borderRadius: "12px 12px 12px 5px",
                        } as React.CSSProperties
                      }
                    >
                      <svg width={24} height={24} viewBox="0 0 24 24" aria-hidden>
                        <MarkPaths />
                      </svg>
                    </Link>
                  )}
                </StatusLogo>
              </div>
              <nav
                ref={nav}
                aria-label="Sections"
                className="panel z-10 m-3.5 mb-0 flex shrink-0 items-center gap-3.5 self-stretch overflow-x-auto rounded-[30px] px-3 py-1 md:m-0 md:gap-2.5 md:w-[76px] md:flex-1 md:flex-col md:overflow-visible md:px-1 md:py-3.5"
              >
                {ITEMS.map((it) => (
                  <DockLink
                    key={it.href}
                    it={it}
                    path={path}
                    badge={it.href === "/pipelines" ? running : undefined}
                  />
                ))}
                {a.ready && <span aria-hidden className="h-8 w-px shrink-0 bg-s4 md:h-px md:w-8" />}
                {a.ready && (
                  <button
                    type="button"
                    aria-expanded={a.open}
                    title={`Assistant (${shortcut()})`}
                    onClick={() => a.setOpen((o) => !o)}
                    className="dock-item relative flex h-16 w-[58px] shrink-0 flex-col md:h-14 items-center justify-center gap-[5px] rounded-2xl text-[11px] font-medium text-t2 aria-expanded:text-t1"
                  >
                    <span
                      className="tile"
                      style={
                        {
                          "--tile": "linear-gradient(155deg,#b9f0d0,#2f8f6a)",
                        } as React.CSSProperties
                      }
                    >
                      <Bot size={18} strokeWidth={1.75} aria-hidden />
                    </span>
                    Assistant
                    {/* closed with something for you: a card waits (yellow) or an answer you have not read (accent) */}
                    {!a.open && a.cardWaits ? (
                      <span aria-label="1 card waits for you" className="dot" />
                    ) : !a.open && a.newAnswer !== null ? (
                      <span aria-label="A new answer" className="dot new" />
                    ) : null}
                  </button>
                )}
                {/* Settings: pinned at a phone bar's right end (the rest scrolls under it); md+ at the panel's foot under
                    a rule the free space pushes down */}
                <span className="sticky right-0 flex shrink-0 items-center gap-3.5 bg-s1 shadow-[12px_0_0_var(--s1)] md:static md:mt-auto md:flex-col md:gap-2.5 md:bg-transparent md:shadow-none">
                  <span aria-hidden className="h-8 w-px shrink-0 bg-s4 md:h-px md:w-8" />
                  <SettingsGear admin={admin} path={path} />
                </span>
              </nav>
            </div>
            {/* md+: the window never scrolls (overflow-clip: not even a focus or scrollIntoView moves it; owner, alpha.5
                item 9), the rail stays put. 60rem (the Mac app's narrowest window, 960 px) and up: the side panel sits
                beside <main> and each scrolls on its own; narrower, the side panel wraps under <main> and the page
                area scrolls as one */}
            {/* the page column: the banner on top pushes the page down (ErrorStates a1) */}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="empty:hidden shrink-0 px-3.5 pt-3.5 md:pr-3.5 md:pl-0">
                <Banner />
              </div>
              {/* the toasts' stack, bottom centre of the page column (kit Toast) */}
              <div id="toasts" className="toasts" />
              <div className="flex min-h-0 min-w-0 flex-1 flex-wrap content-start md:overflow-y-auto min-[60rem]:flex-nowrap min-[60rem]:overflow-hidden min-[60rem]:[&>.aside]:max-h-[calc(100dvh-28px)] min-[60rem]:[&>.aside]:shrink-0 min-[60rem]:[&>.aside]:overflow-y-auto min-[60rem]:[&>main]:min-h-0 min-[60rem]:[&>main]:overflow-y-auto">
                {children}
              </div>
            </div>
          </div>
          {a.ready && <AssistantDrawer a={a} />}
          <TakeDialogs />
        </ToolsContext>
      </AssistantContext>
    </UserContext>
  );
}
