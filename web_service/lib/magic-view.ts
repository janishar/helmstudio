import { stored } from "@/lib/hydrated";

/** A Magic board's zoom (px a second) and horizontal scroll, kept per board in this browser. */
export type BoardView = { pps: number; left: number };
const key = (boardId: string) => `magic-view:${boardId}`;

/** What this browser kept for the board; a bad or missing value is dropped (the default view). */
export function readView(boardId: string, maxPps: number): Partial<BoardView> {
  const v = stored.json<Partial<BoardView>>(key(boardId));
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  return {
    pps: ok(v?.pps) && v.pps >= 2 ? Math.min(v.pps, maxPps) : undefined,
    left: ok(v?.left) ? v.left : undefined,
  };
}

export function saveView(boardId: string, part: Partial<BoardView>) {
  stored.set(key(boardId), JSON.stringify({ ...stored.json<BoardView>(key(boardId)), ...part }));
}
