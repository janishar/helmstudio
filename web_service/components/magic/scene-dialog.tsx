"use client";
// The script (API 1.127, plan 51 phase 4; docs/mock/Preproduction.dc.html frames 1, 6 and 7; contracts/README.md
// "Magic: script"): a scene's dialog (its heading, a plain script editor, the breakdown as Cast · Props · Place chips,
// Break down (the Assistant) and Make frames), Import script (pasted, or a .txt or .fountain file: one scene per
// heading) and the pipeline strip over the board.
import { useState } from "react";
import { Bot, MoreHorizontal, Plus, X } from "lucide-react";
import { Modal } from "@/components/kit";
import { openMenu, type MenuItem } from "@/components/context-menu";
import { ItemButton } from "@/components/item-button";
import { KIND_NAME } from "@/components/magic/icons";
import { sceneMenu, type Act } from "@/components/magic/menus";
import { LookSwitch } from "@/components/magic/request";
import { clock, end, withLook, type AssetKind, type Block } from "@/lib/magic";
import { breakdown, importOps, makeFrameOps, parseScript, sceneNumber } from "@/lib/magic-script";

const PARTS: [AssetKind, string][] = [
  ["character", "Cast"],
  ["prop", "Props"],
  ["place", "Place"],
  ["freeform", "Freeform"],
];

export function SceneDialog({
  act: a,
  block: b,
  onClose,
}: {
  act: Act;
  block: Block | null;
  onClose: () => void;
}) {
  const d = a.doc;
  const fps = d.target.fps;
  if (!b) return null;
  const frames = d.blocks.filter(
    (x) => x.kind === "frame" && x.at < end(b) && end(x) > b.at,
  ).length;
  const parts = breakdown(d, b);
  const set = (req: Partial<Block["request"]>) =>
    a.edit({ op: "block", id: b.id, set: { request: { ...b.request, ...req } } });
  const refs = b.request.refs ?? [];
  const made = makeFrameOps(d, b);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Scene ${sceneNumber(d, b)}`}
      heading={
        <span className="flex items-center gap-2">
          <span className="kb k-scene">{KIND_NAME.scene}</span>
          <b>Scene {sceneNumber(d, b)}</b>
        </span>
      }
      aside={
        <span className="mono text-[11px] text-t2">
          {clock(b.at, fps)} – {clock(end(b), fps)} · {frames} frame{frames === 1 ? "" : "s"}
        </span>
      }
      width="w-[min(94vw,720px)]"
    >
      <div className="flex gap-3.5 max-md:flex-col">
        <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-2">
          <input
            key={`h${b.request.heading}`}
            aria-label="Heading"
            className="in mono h-9 px-3 text-[13px]"
            maxLength={120}
            placeholder="EXT. BUS STOP – NIGHT"
            defaultValue={b.request.heading ?? ""}
            onBlur={(e) =>
              e.target.value !== (b.request.heading ?? "") && set({ heading: e.target.value })
            }
          />
          <textarea
            key={`t${b.request.text}`}
            aria-label="Script"
            className="script-ed min-h-[260px] resize-y"
            maxLength={8000}
            placeholder={"Rain. MARA checks the empty road.\nMARA: Not again."}
            defaultValue={b.request.text ?? ""}
            onBlur={(e) =>
              e.target.value !== (b.request.text ?? "") && set({ text: e.target.value })
            }
          />
        </div>
        <div className="flex flex-[0_0_200px] flex-col gap-2.5">
          <h3 className="m-0 text-[12px] font-semibold text-t2">Breakdown</h3>
          {PARTS.map(([kind, label]) => {
            const left = d.assets.filter((x) => x.kind === kind && !parts[kind].includes(x));
            return (
              <div key={kind} className="flex flex-wrap items-center gap-1.5">
                <span className="w-14 text-[12px] text-t2">{label}</span>
                {parts[kind].map((x) => (
                  <span
                    key={x.id}
                    className={`rc big ${kind === "character" ? "ch" : kind === "place" ? "lk" : ""}`}
                  >
                    @{x.handle}
                    <button
                      type="button"
                      aria-label={`Take @${x.handle} off`}
                      className="ml-1 text-t2"
                      onClick={() =>
                        set({ refs: refs.filter((r) => !("asset" in r) || r.asset !== x.id) })
                      }
                    >
                      <X size={10} aria-hidden />
                    </button>
                  </span>
                ))}
                {left.length > 0 && (
                  <button
                    type="button"
                    aria-label={`Add to ${label}`}
                    className="grid h-6 w-6 place-items-center rounded-md bg-s3 text-t2"
                    onClick={(e) =>
                      openMenu(e, {
                        title: label,
                        items: left.map((x) => ({
                          id: `scene.ref.${x.id}`,
                          label: `@${x.handle}`,
                          onPick: () => set({ refs: [...refs, { asset: x.id }] }),
                        })),
                      })
                    }
                  >
                    <Plus size={12} aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
          {/* API 1.127 (Own Look): a scene's own Look reaches the frames and shots under it */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="w-12 text-[12px] text-t2">Look</span>
            <LookSwitch
              scene
              value={b.request.look_book}
              board={d.look_book}
              onChange={(v) =>
                a.edit({ op: "block", id: b.id, set: { request: withLook(b.request, v) } })
              }
            />
            {typeof b.request.look_book === "object" && a.look && (
              <button
                type="button"
                className="chip sm bevel"
                onClick={() => {
                  onClose();
                  a.look?.(undefined, b.id);
                }}
              >
                Edit
              </button>
            )}
          </div>
          <span className="grow" />
          <button
            type="button"
            className="key inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] whitespace-nowrap"
            disabled={!a.breakDown}
            title={a.breakDown ? "Assistant" : "Needs the Assistant"}
            onClick={() => {
              a.breakDown?.(b.id);
              onClose();
            }}
          >
            <Bot size={14} aria-hidden />
            Break down
          </button>
          <button
            type="button"
            className="chip sm bevel"
            disabled={"error" in made}
            title={"error" in made ? made.error : undefined}
            onClick={() => !("error" in made) && a.edit(made)}
          >
            Make frames
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Import script: pasted or a .txt / .fountain file; one scene per heading, about a minute a page. */
export function ImportScriptDialog({
  act: a,
  open,
  onClose,
}: {
  act: Act;
  open: boolean;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const scenes = parseScript(text);
  const close = () => {
    setText("");
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Import script" width="w-[min(94vw,560px)]">
      <div className="flex flex-col gap-2.5">
        <textarea
          aria-label="Script"
          className="script-ed min-h-[240px] resize-y"
          placeholder={
            "EXT. BUS STOP – NIGHT\n\nRain. MARA checks the empty road.\n\nMARA\nNot again."
          }
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex items-center gap-2">
          <label className="chip sm bevel cursor-pointer">
            Upload
            <input
              type="file"
              accept=".txt,.fountain,text/plain"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
              }}
            />
          </label>
          <span className="grow" />
          <button
            type="button"
            className="key h-9 rounded-xl px-3.5 text-[13px]"
            disabled={!scenes.length}
            onClick={() => {
              if (a.edit(importOps(a.doc, scenes)) !== false) close();
            }}
          >
            Import {scenes.length} scene{scenes.length === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** A scene in the side panel (MD2): "Scene 1 0:00–0:16 ⋯" (its menu), the script cut to a few lines with Show all,
 * its breakdown as chips, then Edit and Make frames. */
export function ScenePanel({ act: a, block: b }: { act: Act; block: Block }) {
  const d = a.doc;
  const parts = breakdown(d, b);
  const [all, setAll] = useState(false);
  const m = sceneMenu(a, b);
  const make = m.items.find((x): x is MenuItem => !!x && x !== "-" && x.id === "scene.make_frames");
  const text = [b.request.heading, b.request.text].filter(Boolean).join("\n\n");
  const long = text.split("\n").length > 6 || text.length > 320;
  return (
    <>
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 truncate">Scene {sceneNumber(d, b)}</h2>
        <span className="mono text-meta text-t2">
          {clock(b.at, d.target.fps, true)}–{clock(end(b), d.target.fps, true)}
        </span>
        <span className="grow" />
        <button
          type="button"
          className="chip h-7 w-7 shrink-0 justify-center p-0"
          aria-label={`Scene ${sceneNumber(d, b)}: menu`}
          onClick={(e) => openMenu(e, m)}
        >
          <MoreHorizontal size={15} aria-hidden />
        </button>
      </div>
      <div className={`script-ed overflow-hidden ${all ? "" : "max-h-[132px]"}`}>
        <b>{b.request.heading}</b>
        {b.request.heading && b.request.text ? "\n\n" : ""}
        {b.request.text}
      </div>
      {long && (
        <button
          type="button"
          className="ghost h-7 self-start px-2 text-meta"
          aria-expanded={all}
          onClick={() => setAll((x) => !x)}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Breakdown">
        {PARTS.flatMap(([kind]) =>
          parts[kind].map((x) => (
            <span
              key={x.id}
              className={`rc big ${kind === "character" ? "ch" : kind === "place" ? "lk" : ""}`}
            >
              @{x.handle}
            </span>
          )),
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" className="chip bevel h-8" onClick={() => a.open(b.id)}>
          Edit
        </button>
        {make && (
          <ItemButton
            item={make}
            className="key flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-meta"
            toggle="none"
            iconOnly={false}
            glyph={null}
          />
        )}
      </div>
    </>
  );
}
