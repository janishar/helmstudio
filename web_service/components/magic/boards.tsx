"use client";
// Magic's board switcher (docs/mock/Search.dc.html frame 2, owner 2026-11-27 "approved"): the board name opens a
// popover with the SearchField (past 8 boards), New board and the boards; each row has its right-click menu (Open,
// Rename, Delete). A right-click on the name keeps the board's own menu (New board, Sample board, Rename, Delete).
// New board asks its size and fps first (MagicBoard frame 12); the header's chip changes them later (API 1.112, Canvas).
import { askName } from "@/components/name-dialog";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { ChevronDown, FolderOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import type { Board, BoardRow } from "@/components/magic/use-board";
import { Marked, NoMatch, SearchField, useSearch, useSlashOpens } from "@/components/search";
import { clock } from "@/lib/format";
import { age } from "@/components/magic/header";
import { SIZES } from "@/components/magic/canvas";

/** The board name's menu for the Assistant (plan 46): its items, and Rename's save with a name. */
export type BoardsMenu = {
  menu: () => { title: string; items: Item[] };
  /** "" once saved, else the refusal */
  rename: (name: string) => Promise<string>;
};

export function BoardSwitcher({
  board,
  menus,
}: {
  board: Board;
  menus?: React.RefObject<BoardsMenu | null>;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const hide = () => pop.current?.hidePopover?.();
  const pick = (b: BoardRow) => {
    hide();
    if (b.id !== board.id) board.switchTo(b.id);
  };
  const [making, setMaking] = useState(false);
  const search = useSearch({
    items: board.boards,
    text: (b) => [b.name],
    id: (b) => b.id,
    onPick: pick,
  });
  const { setQ } = search;
  useEffect(() => {
    const el = pop.current;
    const onToggle = (e: Event) => {
      if ((e as ToggleEvent).newState === "open")
        el?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
      else setQ("");
    };
    el?.addEventListener("toggle", onToggle);
    return () => el?.removeEventListener("toggle", onToggle);
  }, [setQ]);
  useSlashOpens(() => {
    try {
      pop.current?.showPopover?.();
    } catch {
      /* already open (its field hidden: 8 boards or fewer) */
    }
  });

  const rename = (b: BoardRow) =>
    void askName("Board name", b.name).then((name) => name && board.rename(name, b.id));
  const only = board.boards.length > 1 ? undefined : "It's the only board";
  // the name's own menu: the board rows moved to the popover (plan 46: the Assistant's `board`)
  const boardMenuOf = () => ({
    title: board.name,
    items: [
      { id: "boards.new", label: "New board", icon: Plus, onPick: () => setMaking(true) },
      { id: "boards.sample", label: "Sample board", onPick: board.sampleBoard },
      { id: "boards.rename", label: "Rename", icon: Pencil, onPick: () => rename(board) },
      "-",
      {
        id: "boards.delete",
        label: "Delete board",
        icon: Trash2,
        danger: true,
        off: only,
        onPick: () => board.remove(),
      },
    ] as Item[],
  });
  const boardMenu = (e: React.MouseEvent) => openMenu(e, boardMenuOf());
  // the board's own menu as the Assistant's `board` (magicMenu): Rename with a value saves as the name dialog does
  useImperativeHandle(menus, () => ({
    menu: boardMenuOf,
    rename: (name: string) => board.rename(name, board.id),
  }));
  const row = (b: BoardRow) => (
    <button
      key={b.id}
      id={search.rowId(b)}
      type="button"
      aria-current={b.id === board.id || undefined}
      className={`flex items-center gap-2 rounded-field px-3 py-1.5 text-left hover:bg-s3 ${search.rows[search.active] === b ? "sf-on" : ""}`}
      onClick={() => pick(b)}
      onContextMenu={(e) =>
        openMenu(e, {
          title: b.name,
          items: [
            { id: "boards.open", label: "Open", icon: FolderOpen, onPick: () => pick(b) },
            {
              id: "boards.rename",
              label: "Rename",
              icon: Pencil,
              onPick: () => (hide(), rename(b)),
            },
            "-",
            {
              id: "boards.delete",
              label: "Delete",
              icon: Trash2,
              danger: true,
              off: only,
              onPick: () => (hide(), board.remove(b.id)),
            },
          ] as Item[],
        })
      }
    >
      {/* Cards 2.9: the name, then "edited 2 h · 5 lanes · 0:42"; the open board's a1 dot */}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-ui font-medium">
          <Marked text={b.name} q={search.q} />
        </span>
        {b.updated_at && (
          <span className="mono text-micro text-t2">
            {[
              `edited ${age(b.updated_at)}`,
              b.lanes != null && `${b.lanes} ${b.lanes === 1 ? "lane" : "lanes"}`,
              b.frames != null && b.fps && clock(b.frames / b.fps),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
      </span>
      {b.id === board.id && (
        <span className="h-2 w-2 shrink-0 rounded-full bg-a1" aria-label="Open now" />
      )}
    </button>
  );
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        popoverTarget="magic-boards"
        onContextMenu={boardMenu}
        title={board.name}
        className="flex h-10 min-w-0 items-center gap-2 rounded-field bg-transparent px-3 font-display text-lg font-bold tracking-[0.02em]"
        style={{ anchorName: "--magic-boards" } as React.CSSProperties}
      >
        <span className="truncate">{board.name}</span>
        <ChevronDown size={16} className="shrink-0" aria-hidden />
      </button>
      <div
        ref={pop}
        id="magic-boards"
        popover="auto"
        role="dialog"
        aria-label="Boards"
        className="pop w-[min(380px,calc(100vw-32px))] p-2"
        style={
          {
            positionAnchor: "--magic-boards",
            positionArea: "bottom span-right",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        <div className="flex max-h-[60vh] flex-col gap-0.5 [&>*]:shrink-0">
          {search.show && <SearchField {...search.field} label="Search boards" className="mb-1" />}
          <button
            type="button"
            className="chip bevel mb-1 justify-center rounded-field bg-s4"
            onClick={() => (hide(), setMaking(true))}
          >
            <Plus size={14} aria-hidden /> New board
          </button>
          <div className="flex min-h-0 shrink! flex-col gap-0.5 overflow-y-auto [&>*]:shrink-0">
            {search.q && !search.rows.length && (
              <NoMatch what="boards" onClear={() => search.setQ("")} />
            )}
            {search.shown.map(row)}
          </div>
        </div>
      </div>
      <Modal
        open={making}
        onClose={() => setMaking(false)}
        title="New board"
        width="w-[min(92vw,440px)]"
      >
        <NewBoard
          onClose={() => setMaking(false)}
          onCreate={(name, width, height, fps) => {
            setMaking(false);
            board.newBoard({ width, height, fps, sample_rate: 48000 }, name || undefined);
          }}
        />
      </Modal>
    </>
  );
}

const FPS = [24, 25, 30, 50, 60];
const field = "in h-[38px]";

/** The New board form, as the Timeline's New sequence (name, width, height, frame rate) with a Size preset above
 * them; the header's chip opens Canvas to change them later. */
function NewBoard({
  onCreate,
  onClose,
}: {
  onCreate: (name: string, w: number, h: number, fps: number) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [w, setW] = useState("1280");
  const [h, setH] = useState("720");
  const [fps, setFps] = useState("24");
  const preset = SIZES.findIndex((s) => String(s.w) === w && String(s.h) === h);
  // a side: a whole number, 16 to 8192 (studio's rule), a multiple of 8 (API 1.112: 1080 is not a multiple of 16)
  const dim = (v: string) => /^\d+$/.test(v) && +v >= 16 && +v <= 8192 && +v % 8 === 0;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(name.trim(), +w, +h, +fps);
      }}
    >
      <label htmlFor="nb-name" className="text-[13px]">
        Name
      </label>
      <input
        id="nb-name"
        className={field}
        value={name}
        maxLength={80}
        placeholder="Untitled board"
        onChange={(e) => setName(e.target.value)}
      />
      <div>
        <label htmlFor="nb-size" className="label">
          Size
        </label>
        <select
          id="nb-size"
          className={field}
          value={preset}
          onChange={(e) => {
            const s = SIZES[+e.target.value];
            if (!s) return;
            setW(String(s.w));
            setH(String(s.h));
          }}
        >
          {SIZES.map((s, i) => (
            <option key={s.label} value={i}>
              {s.label}
            </option>
          ))}
          <option value={-1}>Custom</option>
        </select>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label htmlFor="nb-w" className="label">
            Width
          </label>
          <input
            id="nb-w"
            className={field}
            inputMode="numeric"
            value={w}
            onChange={(e) => setW(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="nb-h" className="label">
            Height
          </label>
          <input
            id="nb-h"
            className={field}
            inputMode="numeric"
            value={h}
            onChange={(e) => setH(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="nb-fps" className="label">
            Frame rate
          </label>
          <select
            id="nb-fps"
            className={field}
            value={fps}
            onChange={(e) => setFps(e.target.value)}
          >
            {FPS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="m-0 text-[12px] text-t2">Width and height in steps of 8. Sound is 48 kHz.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="chip bevel rounded-field" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="h-10 rounded-field bg-a1 px-[18px] text-[13px] font-semibold text-on1"
          disabled={!(dim(w) && dim(h))}
        >
          Create
        </button>
      </div>
    </form>
  );
}
