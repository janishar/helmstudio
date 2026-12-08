"use client";
// A stage's page in the side panel (plan 62 MD1, MD6; RedesignMagicDeep): picked from the stage chip's list. Its name
// and count with ⋯ (the stage's menu: Open, Run this stage), what the stage holds (scenes, assets, the Look, frames,
// shots), each with its own right-click menu, and the stage's run as the one key at the foot ("Make 5 sheets").
import { MoreHorizontal, X } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { StatusChip } from "@/components/magic/lanes";
import { LookEditor } from "@/components/magic/look-book";
import {
  assetMenu,
  blockMenu,
  lookMenu,
  stageMenu,
  stageWork,
  type Act,
} from "@/components/magic/menus";
import { stageCount } from "@/components/magic/header";
import { ASSET_KIND_NAME, sheetTake } from "@/lib/magic-assets";
import { statusOf, type Block } from "@/lib/magic";
import { scenesOf, stages, type Stage } from "@/lib/magic-script";
import { plural } from "@/lib/format";

/** The stage's key at the foot: what its run does, said short. */
const KEY: Partial<Record<Stage["id"], (n: number) => string>> = {
  breakdown: () => "Break down",
  sheets: (n) => `Make ${plural(n, "sheet")}`,
  storyboard: (n) => `Draw ${plural(n, "frame")}`,
  shots: (n) => `Run ${plural(n, "shot")}`,
};

export function StagePage({
  act: a,
  id,
  importing,
  onImporting,
  onClose,
}: {
  act: Act;
  id: Stage["id"];
  /** the Look page's From Looks */
  importing: boolean;
  onImporting: (on: boolean) => void;
  /** back to the board's panel */
  onClose: () => void;
}) {
  const d = a.doc;
  const s = stages(d, (b) => statusOf(d, b, a.takes).s === "done", String).find(
    (x) => x.id === id,
  )!;
  const w = stageWork(a, id);
  const key = KEY[id];
  const row = (b: Block, text: string) => (
    <button
      key={b.id}
      type="button"
      className="vr"
      onClick={() => (b.kind === "frame" ? a.open(b.id) : a.select([b.id]))}
      onContextMenu={(e) => openMenu(e, blockMenu({ ...a, sel: [b.id] }, b))}
    >
      <span className="min-w-0 grow truncate">{text}</span>
      {b.kind !== "scene" && <StatusChip d={d} b={b} takes={a.takes} />}
    </button>
  );
  const frames = d.blocks.filter((b) => b.kind === "frame");
  return (
    <section className="flex min-h-0 grow flex-col gap-3" aria-label={`${s.name} stage`}>
      <div className="flex items-center gap-2">
        <h2 className="m-0">{importing ? "From Looks" : s.name}</h2>
        {id !== "look" && <span className="mono text-meta text-t2">{stageCount(s)}</span>}
        <span className="grow" />
        {id === "look" && (
          <button type="button" className="chip sm bevel" onClick={() => onImporting(!importing)}>
            {importing ? "Back" : "From Looks"}
          </button>
        )}
        <button
          type="button"
          className="chip sm bevel w-8 justify-center px-0"
          aria-label={`${s.name}: menu`}
          onClick={(e) => openMenu(e, id === "look" ? lookMenu(a) : stageMenu(a, id))}
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="grid size-7 place-items-center rounded-lg text-t2 hover:text-t1"
          aria-label="Close"
          onClick={onClose}
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      <div className="vrs flex min-h-0 grow flex-col gap-0.5 overflow-y-auto">
        {id === "look" && <LookEditor act={a} importing={importing} onImporting={onImporting} />}
        {id === "script" &&
          scenesOf(d).map((b, i) => row(b, `${i + 1} · ${b.request.heading || b.name}`))}
        {(id === "breakdown" || id === "sheets") && (
          <div className="grid grid-cols-3 gap-2">
            {d.assets.map((x) => {
              const t = sheetTake(x) ?? x.sheet[0];
              return (
                <button
                  key={x.id}
                  type="button"
                  className="flex min-w-0 flex-col gap-1 text-left text-micro"
                  onClick={() => a.openAsset?.(x.id)}
                  onContextMenu={(e) => openMenu(e, assetMenu(a, x))}
                >
                  <span
                    className={`grid aspect-square w-full place-items-center rounded-field bg-s2 bg-cover bg-center font-semibold text-t2 ${t ? "" : "shadow-[inset_0_0_0_1.5px_var(--dash)]"}`}
                    style={t ? { backgroundImage: a.takes[t]?.art } : undefined}
                  >
                    {!t && x.name.slice(0, 1).toUpperCase()}
                  </span>
                  <b className="truncate text-meta">@{x.handle}</b>
                  <span className="text-t2">
                    {id === "sheets"
                      ? sheetTake(x)
                        ? "Sheet"
                        : "No sheet"
                      : ASSET_KIND_NAME[x.kind]}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {(id === "storyboard" || id === "animatic") &&
          frames.map((b, i) =>
            row(
              b,
              `F${i + 1} · ${b.name.split(" · ")[0]} · ${plural(b.request.panels?.length ?? 0, "panel")}`,
            ),
          )}
        {id === "shots" &&
          d.blocks.filter((b) => b.kind === "video").map((b) => row(b, b.name.split(" · ")[0]))}
      </div>
      {key && w.n > 0 && (
        <button
          type="button"
          className="key flex h-10 shrink-0 items-center justify-center self-start rounded-field px-4 text-ui"
          onClick={w.go}
        >
          {key(w.n)}
        </button>
      )}
    </section>
  );
}
