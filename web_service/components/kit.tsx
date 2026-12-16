"use client";
// Small shared pieces: the logo, the theme select, the info button, error notes, a modal dialog and its footer, the
// toast, empty and loading states, the page header, the Models link and an upload's state (plan 62 P1).
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useTheme } from "next-themes";
import { ArrowUpRight, ChevronLeft, ChevronRight, X, type LucideIcon } from "lucide-react";
import { THEMES } from "@/lib/themes";
import { progressText, type UploadProgress } from "@/lib/takes";
import { OUTAGE_TEXT, useHealth } from "@/lib/health";
import { desktop } from "@/lib/desktop";

/** Logo A's mark (docs/brand/logo/a-as-drawn), 24 grid: `arch`, then `stem` for the stem and the playhead flag. */
export function MarkPaths({
  arch = "currentColor",
  stem = "currentColor",
}: {
  arch?: string;
  stem?: string;
}) {
  const line = { fill: "none", strokeWidth: 3.2, strokeLinecap: "round" } as const;
  return (
    <>
      <path
        d="M8 16C8 12.4 10.4 10.6 13.3 10.6S18.4 12.6 18.4 16V21"
        style={{ ...line, stroke: arch }}
      />
      <path d="M8 7V21" style={{ ...line, stroke: stem }} />
      <path
        d="M5.3 1.6H10.7A.9.9 0 0 1 11.6 2.5V5L8 8.4L4.4 5V2.5A.9.9 0 0 1 5.3 1.6Z"
        style={{ fill: stem }}
      />
    </>
  );
}

/** The helmstudio mark in --on1 on its accent gradient tile (docs/mock/SignIn.dc.html: 28 px in 44 px). */
export function Logo({ size = 44 }: { size?: number }) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center text-on1"
      style={{
        width: size,
        height: size,
        borderRadius: "14px 14px 14px 6px",
        background: "linear-gradient(155deg, var(--a1), var(--a2))",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,.5), inset 0 -4px 6px color-mix(in srgb, var(--shd) 35%, transparent), 0 10px 18px -6px color-mix(in srgb, var(--shd) 80%, transparent)",
      }}
    >
      <svg width={(size * 7) / 11} height={(size * 7) / 11} viewBox="0 0 24 24">
        <MarkPaths />
      </svg>
    </span>
  );
}

/** The theme dropdown; next-themes keeps the choice in localStorage. Empty until mounted (the server can't know). */
export function ThemeSelect({ id, className }: { id: string; className?: string }) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the stored theme is only known in the browser
    setMounted(true);
  }, []);
  return (
    <select
      id={id}
      className={className ?? "in"}
      value={mounted ? theme : "forest"}
      onChange={(e) => setTheme(e.target.value)}
    >
      {THEMES.map((t) => (
        <option key={t.id} value={t.id}>
          {t.label}
        </option>
      ))}
    </select>
  );
}

/** Tells the Mac app the theme in use, so its own windows (Settings, updates, start) follow it (RedesignHubSystem S12).
 * Renders nothing; in a browser there is no bridge and it does nothing. */
export function DesktopTheme() {
  const { theme } = useTheme();
  useEffect(() => {
    if (theme) desktop()?.setTheme?.(theme);
  }, [theme]);
  return null;
}

/** A small "i" button whose popover holds an explanation, so the screen itself stays short. */
export function Info({
  children,
  label = "More information",
}: {
  children: ReactNode;
  label?: string;
}) {
  const id = "info" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <>
      <button
        type="button"
        className="info ml-1.5"
        aria-label={label}
        popoverTarget={id}
        style={{ anchorName: `--${id}` } as React.CSSProperties}
      >
        i
      </button>
      {/* a span, not a div: callers put Info inside <p> and headings, where a div breaks the parse (hydration #418) */}
      <span
        id={id}
        popover="auto"
        className="pop w-max max-w-72 text-[13px] font-normal tracking-normal text-t1"
        style={
          {
            positionAnchor: `--${id}`,
            positionArea: "bottom span-right",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        {children}
      </span>
    </>
  );
}

/** An error message with an optional retry. */
export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  // the banner says it once (docs/mock/ErrorStates.dc.html a1): a note for the same cause is held back meanwhile
  const down = useHealth().down;
  if (down && children === OUTAGE_TEXT) return null;
  return (
    <p role="alert" className="err">
      {children}
      {onRetry && (
        <button
          type="button"
          className="chip ml-auto h-chip-sm text-[12px] text-t1"
          onClick={onRetry}
        >
          Retry
        </button>
      )}
    </p>
  );
}

/** A modal <dialog>, open while `open`; Escape, the × button or a click on the backdrop call `onClose`. */
export function Modal({
  open,
  onClose,
  title,
  width = "w-[min(92vw,380px)]",
  back,
  aside,
  heading,
  tools,
  end,
  foot,
  children,
}: {
  /** what sits at the title line's right, before × (a dialog's "Used in 12 ▾" and ⋯, plan 62 MD3, MD9) */
  end?: ReactNode;
  /** the footer (RedesignDialogs 4.1): an s5 line, the status at the left (mono 12, t2), a ghost Cancel (closes; a
   * string renames it, false drops it) and the actions (one 40 px .key) */
  foot?: { status?: ReactNode; cancel?: string | false; actions?: ReactNode };
  /** what sits on the title's line after the title (the block dialog's dropdowns, plan 53) */
  tools?: ReactNode;
  open: boolean;
  onClose: () => void;
  title: string;
  /** the dialog's width class */
  width?: string;
  /** a "Back" button before the title (a dialog's second view, docs/mock/VoicePicker.dc.html) */
  back?: () => void;
  /** a small note on the title's line, after it ("2 of 2") */
  aside?: ReactNode;
  /** what the title's line shows instead of `title` (a kind's badge and a name); `title` stays its name */
  heading?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // closed because `open` went false: the parent already knows, and its onClose would undo what it did next (the
  // Timeline's Sequences → + New sequence set the dialog to "new", then this close event set it back to none)
  const shut = useRef(false);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) {
      shut.current = false;
      d.showModal();
      // showModal focuses the first button, the ×, and Safari rings it: keep the focus on the dialog instead
      if (document.activeElement === d.querySelector("[data-close]")) d.focus();
    }
    if (!open && d?.open) {
      shut.current = true;
      d.close();
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      // only this dialog's own close: React bubbles a nested dialog's (a picker inside an editor) up its tree
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        if (shut.current) shut.current = false;
        else onClose();
      }}
      onClick={(e) => {
        // the backdrop's clicks land on the dialog itself, outside its box (its padding is inside)
        const d = e.currentTarget;
        const r = d.getBoundingClientRect();
        const out =
          e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        if (e.target === d && out) d.close();
      }}
      aria-label={title}
      tabIndex={-1}
      className={`pop m-auto ${width} p-5 text-t1 outline-none backdrop:bg-black/50`}
    >
      <div className="mb-4 flex min-h-7 shrink-0 items-center justify-between gap-2">
        {back && (
          <button
            type="button"
            aria-label="Back"
            onClick={back}
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-s3 text-t2"
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
        )}
        {/* min-w-0: a long heading (a take's title) truncates instead of widening the dialog, which then scrolled sideways */}
        <div className={`${tools ? "" : "mr-auto"} flex min-w-0 items-baseline gap-2`}>
          <h2 className="m-0 min-w-0 font-display text-base font-bold">{heading ?? title}</h2>
          {aside && <span className="text-[11px] text-t2">{aside}</span>}
        </div>
        {tools && <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">{tools}</div>}
        {end && <div className="flex shrink-0 items-center gap-1.5">{end}</div>}
        <button
          type="button"
          aria-label="Close"
          data-close
          onClick={() => ref.current?.close()}
          className="grid size-7 shrink-0 place-items-center rounded-lg hover:bg-s3"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      {open && children}
      {open && foot && (
        <div className="mfoot">
          {foot.status != null && <span className="mfoot-st">{foot.status}</span>}
          <span className="grow" />
          {foot.cancel !== false && (
            <button type="button" className="ghost h-key" onClick={() => ref.current?.close()}>
              {foot.cancel ?? "Cancel"}
            </button>
          )}
          {foot.actions}
        </div>
      )}
    </dialog>
  );
}

/** One toast (RedesignDialogs 4.3, AssistantGlobal G12): a glyph, the line, at most two small actions, × and a 2 px
 * timer bar. It closes itself after 6 s, 10 s when it holds Undo (`undo`); `ms` null keeps it (a step under way);
 * the pointer over it holds the timer. Toasts stack bottom centre of the page column, at most two (the shell's
 * #toasts; alone, in place). */
export function Toast({
  tone,
  actions,
  undo,
  ms,
  onClose,
  children,
}: {
  /** ok ✓, bad !, wait (a warn dot); none: no glyph */
  tone?: "ok" | "bad" | "wait";
  actions?: ReactNode;
  undo?: boolean;
  ms?: number | null;
  /** × and the timer; absent: neither */
  onClose?: () => void;
  children: ReactNode;
}) {
  const life = ms === undefined ? (undo ? 10_000 : 6_000) : ms;
  const [held, setHeld] = useState(false);
  const left = useRef(life ?? 0);
  useEffect(() => {
    if (life == null || !onClose || held) return;
    const at = Date.now();
    const t = setTimeout(onClose, left.current);
    return () => {
      clearTimeout(t);
      left.current -= Date.now() - at;
    };
  }, [life, onClose, held]);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the shell's stack is only found in the browser
    setHost(document.getElementById("toasts"));
  }, []);
  const toast = (
    <div
      role={tone === "bad" ? "alert" : "status"}
      className="toast"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
    >
      {tone && (
        <span className={`gl ${tone}`} aria-hidden>
          {tone === "ok" ? "✓" : tone === "bad" ? "!" : ""}
        </span>
      )}
      <span className="tx">{children}</span>
      {actions}
      {onClose && (
        <button type="button" className="tx-x" aria-label="Close" onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      )}
      {onClose && life != null && (
        <span
          className="timer"
          aria-hidden
          style={{ animationDuration: `${life}ms` } as React.CSSProperties}
        />
      )}
    </div>
  );
  return host ? createPortal(toast, host) : <div className="toasts">{toast}</div>;
}

/** An empty place (RedesignDialogs 4.4): one line and at most one action. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-st">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** Loading (RedesignDialogs 4.5): a shimmer grid of `n` cards, or `rows` lines, in place of "Loading…". */
export function Skeleton({
  n = 6,
  rows,
  label = "Loading",
}: {
  n?: number;
  rows?: number;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} aria-busy className={rows ? "skl" : "skg"}>
      {rows
        ? Array.from({ length: rows }, (_, i) => (
            <span key={i} className="sk h-4" style={{ width: `${80 - ((i * 17) % 35)}%` }} />
          ))
        : Array.from({ length: n }, (_, i) => (
            <span key={i} className="skc">
              <span className="sk" />
              <span className="sk h-3" style={{ width: `${80 - ((i * 13) % 30)}%` }} />
              <span className="sk h-2.5" style={{ width: `${50 - ((i * 7) % 15)}%` }} />
            </span>
          ))}
    </div>
  );
}

/** An editor's loading state (Magic, Timeline; RedesignDialogs 4.5, MagicTimeline S11): the header's and lanes'
 * shimmer bars, shown after 0.4 s so a quick open shows none; `failed`: its note and Retry over the bars. */
export function EditorSkeleton({
  label,
  failed,
  className = "",
}: {
  label: string;
  failed?: ReactNode;
  className?: string;
}) {
  return (
    <main id="main" className={`flex min-w-0 flex-1 flex-col px-5 pt-4 pb-5 ${className}`}>
      <div
        className="skl ed-wait relative"
        role={failed ? undefined : "status"}
        aria-label={failed ? undefined : label}
      >
        {[44, 56, 104, 118, 84].map((h, i) => (
          <span key={i} className="sk" style={{ height: h, width: i ? "100%" : "40%" }} />
        ))}
        {failed && (
          <div
            role="alert"
            className="err absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 shadow-[0_24px_40px_-12px_color-mix(in_srgb,var(--shd)_80%,transparent)]"
          >
            {failed}
          </div>
        )}
      </div>
    </main>
  );
}

/** Every page's header (RedesignShell 3.5): 60 px, the title, a context chip, the tabs (a `.seg`), then search and
 * the actions at the right. Pages adopt it in their own phase. */
export function PageHeader({
  title,
  context,
  tabs,
  search,
  children,
}: {
  title: ReactNode;
  /** a chip after the title (the session, the board, the sequence) */
  context?: ReactNode;
  tabs?: ReactNode;
  search?: ReactNode;
  /** the actions, at the right */
  children?: ReactNode;
}) {
  return (
    <header className="flex h-header shrink-0 items-center gap-2.5">
      {/* a page's name keeps its width (at 1280 the Gallery's crowded line shrank it to nothing); a built title truncates */}
      <h1
        className={`m-0 mr-1.5 truncate font-display text-display ${typeof title === "string" ? "shrink-0" : "min-w-0"}`}
      >
        {title}
      </h1>
      {context}
      {tabs}
      {search}
      <span className="grow" />
      {children}
    </header>
  );
}

/** The pipeline pages' breadcrumb (RedesignPipelinesEntry P5): a link per level above, then the page's own name as the
 * page's h1 (display type); `after` sits on the same line (a version, a row's stepper). */
export function Crumbs({
  trail,
  title,
  after,
}: {
  trail: [ReactNode, string][];
  title: ReactNode;
  after?: ReactNode;
}) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      {trail.map(([label, href], i) => (
        <Fragment key={i}>
          <Link href={href}>{label}</Link>
          <ChevronRight size={14} aria-hidden className="shrink-0" />
        </Fragment>
      ))}
      <h1 className="m-0 min-w-0 truncate font-display text-display text-t1">{title}</h1>
      {after}
    </nav>
  );
}

/** The Models page, scrolled to `model` (an id or a family) with a ring for 1.5 s (RedesignShell 3.6). */
export const modelsHref = (model?: string | null) =>
  model ? `/models?model=${encodeURIComponent(model)}` : "/models";

/** The shared link to Models: the link look (a2, no underline), "›" after it unless it sits inside a sentence. */
export function ModelsLink({
  model,
  arrow = true,
  onClick,
  children = "Models",
}: {
  model?: string | null;
  arrow?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <Link href={modelsHref(model)} className="lk" onClick={onClick}>
      {children}
      {arrow && <span aria-hidden> ›</span>}
    </Link>
  );
}

/** The link chip's look, for a button that goes somewhere ("All settings ›"): the chip, t2, t1 on hover. */
export const LINK_CHIP = "chip h-chip-sm gap-1.5 text-[12px] text-t2 hover:text-t1";

/** A link that goes somewhere, never underlined (owner, 2026-12-08: "see wherever underline replace with better
 * ui"): a small chip with an optional icon and "›" (↗ when it leaves the app). `inline` is the `.lk` look for a link
 * inside a sentence or a tooltip; focus shows the ring as every control does. */
export function LinkChip({
  href,
  icon: Icon,
  external = false,
  inline = false,
  onClick,
  className = "",
  children,
  ...aria
}: {
  href: string;
  icon?: LucideIcon;
  external?: boolean;
  inline?: boolean;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const props = {
    href,
    onClick,
    className: `${inline ? "lk inline-flex items-center gap-0.5" : LINK_CHIP} ${className}`.trim(),
    ...aria,
  };
  const body = (
    <>
      {Icon && <Icon size={13} aria-hidden className="shrink-0" />}
      {children}
      {external ? (
        <ArrowUpRight size={13} aria-hidden className="shrink-0" />
      ) : (
        !inline && <ChevronRight size={13} aria-hidden className="shrink-0" />
      )}
    </>
  );
  return external ? (
    <a {...props} target="_blank" rel="noreferrer">
      {body}
    </a>
  ) : (
    <Link {...props}>{body}</Link>
  );
}

/** A pending upload's state (docs/mock/UploadOptimise.dc.html): "Optimising…" (an image), "Optimising 62%" (audio) or
 * "Uploading 48%", the bar while a fraction is known, and the mono line ("12.4 → 1.9 MB · WebP", "as is"). */
export function UploadStatus({ p, name }: { p: UploadProgress; name: string }) {
  const pct = p.f === undefined ? undefined : Math.round(p.f * 100);
  return (
    <>
      <span aria-live="polite" className="text-t1">
        {progressText(p)}
      </span>
      {pct !== undefined && (
        <span
          role="progressbar"
          aria-label={`${p.step === "uploading" ? "Uploading" : "Optimising"} ${name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="block h-1 w-full overflow-hidden rounded-[2px] bg-inset"
        >
          <span className="block h-full bg-a2" style={{ width: `${pct}%` }} />
        </span>
      )}
      {p.line && <span className="mono text-[11px] text-t2">{p.line}</span>}
    </>
  );
}
