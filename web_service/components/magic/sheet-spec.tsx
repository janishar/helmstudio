"use client";
// The boxes of an asset's next sheet (API 1.128, plan 57; docs/mock/SheetSpec.dc.html frames 1-6; design system
// SheetSpec): a character's layout chips (a prop's and a place's From scenes / Default pill), the boxes drawn to scale
// with their scene tags, Used in beside them, + Box and Redraft under them; a click opens a box's popup (name, pose,
// width and height in simple fractions, tags, Remove), a right-click its menu (Edit, Remove). Every change is the
// asset op's spec, checked first as studio checks it. API 1.129: the user's saved layouts follow the built-in ones
// (SheetSpec frame 9): Save as layout names the boxes shown; a saved chip's right-click Rename, Delete.
import { useEffect, useState, type ReactNode } from "react";
import { BookmarkPlus, ChevronDown, Plus, RotateCcw, Sparkles, X } from "lucide-react";
import { ChipPop } from "@/components/magic/request";

/** closes the popup a pick sits in */
const hide = (e: React.MouseEvent) =>
  (e.currentTarget.closest("[popover]") as HTMLElement | null)?.hidePopover?.();
import { openMenu } from "@/components/context-menu";
import { boxMenu, layoutMenu, type Act } from "@/components/magic/menus";
import { askName } from "@/components/name-dialog";
import { api, message, ok, type S } from "@/lib/api";
import type { Asset } from "@/lib/magic";
import {
  FRACTIONS,
  FRACTION_LABEL,
  LAYOUTS,
  LAYOUT_NAME,
  TAGS,
  addBox,
  bare,
  drafted,
  layoutSpec,
  normSpec,
  removeBox,
  setHeight,
  setWidth,
  type SheetSpec,
} from "@/lib/magic-sheet";

const TAG = /^[a-z][a-z0-9 -]{0,23}$/;
const same = (a: number, b: number) => Math.abs(a - b) < 0.001;

/** The asset's sheet drafted by studio from its note and scenes (GET …/sheet-draft); null until it answers or with
 * no board (a sample). */
export function useDraft(board: string | undefined, x: Asset) {
  const [draft, setDraft] = useState<SheetSpec | null>(null);
  const fetchDraft = () =>
    board
      ? ok(
          api.GET("/v1/studio/magic/boards/{board_id}/assets/{asset_id}/sheet-draft", {
            params: { path: { board_id: board, asset_id: x.id } },
          }),
        ).then((s) => s as SheetSpec)
      : Promise.reject(new Error("Drafts come with the board"));
  const want = !!board && x.kind !== "freeform" && !x.spec;
  useEffect(() => {
    if (!want) return;
    let live = true;
    fetchDraft().then(
      (s) => live && setDraft(s),
      () => undefined, // the default shows
    );
    return () => {
      live = false;
    };
    // once per asset opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, x.id]);
  return { draft, fetchDraft };
}

type Saved = S<"MagicSheetLayout">;

/** The user's saved layouts (GET /magic/sheet-layouts); `load` reads them again after a change. */
function useSaved() {
  const [list, setList] = useState<Saved[]>([]);
  const load = () =>
    ok(api.GET("/v1/studio/magic/sheet-layouts")).then(
      (r) => setList(r.layouts),
      () => undefined, // none shown
    );
  useEffect(() => {
    void load();
  }, []);
  return { list, load };
}

/** The same boxes (a saved layout's chip is pressed while the spec shown is its). */
const key = (s: SheetSpec) =>
  JSON.stringify(s.boxes.map((b) => [b.name, b.pose, b.tags, b.x, b.y, b.w, b.h]));

export function SheetBoxes({
  act: a,
  x,
  spec,
  redraft,
  size,
}: {
  act: Act;
  x: Asset;
  /** the boxes shown: the asset's spec, else studio's draft, else its kind's default */
  spec: SheetSpec;
  /** a fresh draft from the note and the scenes (absent: none here) */
  redraft?: () => Promise<SheetSpec>;
  /** the Reference switch and the size chip, under the boxes (MD3) */
  size?: ReactNode;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const layouts = LAYOUTS[x.kind] ?? [];
  const saved = useSaved();
  const mine = saved.list.filter((l) => l.kind === x.kind);
  const shown = mine.find((l) => key(l.spec as SheetSpec) === key(spec));
  const fail = (e: unknown) => setError(message(e));
  /** a saved layout changed: the list read again, an earlier Name taken gone */
  const done = () => (setError(""), saved.load());
  const savedChips = mine.map((l) => (
    <button
      key={l.id}
      type="button"
      className="vr"
      aria-pressed={shown === l}
      onClick={(e) => {
        setOpen(null);
        put(l.spec as SheetSpec);
        hide(e);
      }}
      onContextMenu={(e) =>
        openMenu(
          e,
          layoutMenu(l.name, {
            rename: () =>
              void askName("Rename layout", l.name, { max: 40 }).then((name) => {
                if (name)
                  void ok(
                    api.PATCH("/v1/studio/magic/sheet-layouts/{layout_id}", {
                      params: { path: { layout_id: l.id } },
                      body: { name },
                    }),
                  ).then(done, fail);
              }),
            remove: () =>
              void ok(
                api.DELETE("/v1/studio/magic/sheet-layouts/{layout_id}", {
                  params: { path: { layout_id: l.id } },
                }),
              ).then(done, fail),
          }),
        )
      }
    >
      {l.name}
    </button>
  ));
  const d = a.doc;
  // the diagram: a place's sheet is the board's shape
  const ratio = x.kind === "place" ? `${d.target.width} / ${d.target.height}` : "1 / 1";
  const layoutName = shown?.name ?? (spec.layout ? LAYOUT_NAME[spec.layout] : "Layout");
  /** the spec stored, when it passes studio's rules; else why, in the popup or under the boxes */
  const put = (next: SheetSpec | undefined) => {
    if (!next) return false;
    const s = bare(next);
    const why = normSpec(s, x.kind);
    setError(why);
    if (why) return false;
    a.edit({ op: "asset", id: x.id, set: { spec: s } });
    return true;
  };
  const more = addBox(spec);
  const box = open != null ? spec.boxes[open] : undefined;
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Boxes">
      <div className="flex flex-wrap items-center gap-2">
        {layouts.length > 1 || mine.length > 0 ? (
          <ChipPop
            label="Layout"
            value={layoutName}
            below
            width={220}
            chip={{
              className: "chip bevel rounded-field bg-s4 text-[12px]",
              body: (
                <>
                  {layoutName}
                  <ChevronDown size={13} aria-hidden />
                </>
              ),
            }}
          >
            <div className="vl" role="group" aria-label="Layout">
              {layouts.map((l) => (
                <button
                  key={l}
                  type="button"
                  className="vr"
                  aria-pressed={!shown && spec.layout === l}
                  onClick={(e) => {
                    setOpen(null);
                    put(layoutSpec(l));
                    hide(e);
                  }}
                >
                  {LAYOUT_NAME[l]}
                </button>
              ))}
              {savedChips}
            </div>
          </ChipPop>
        ) : drafted(spec) ? (
          <span className="ss-pill ss-from">
            <Sparkles size={12} aria-hidden />
            From scenes
          </span>
        ) : (
          <span className="ss-pill ss-def">Default</span>
        )}
        <span className="grow" />
        <span className="text-meta text-t2">
          {spec.boxes.length} box{spec.boxes.length === 1 ? "" : "es"}
        </span>
      </div>
      <div className="relative flex min-w-0">
        <div
          className="ss-dg shrink-0"
          role="list"
          aria-label="Boxes"
          style={{
            aspectRatio: ratio,
            height: x.kind === "place" ? undefined : "min(240px, 28vh)",
            width: x.kind === "place" ? "100%" : undefined,
          }}
        >
          {spec.boxes.map((b, i) => (
            <button
              key={b.name}
              type="button"
              role="listitem"
              aria-label={b.name}
              aria-current={open === i || undefined}
              title={b.pose || b.name}
              className={`ss-bx${b.scene ? " dr" : ""}${open === i ? " sel" : ""}`}
              style={{
                left: `${b.x * 100}%`,
                top: `${b.y * 100}%`,
                width: `${b.w * 100}%`,
                height: `${b.h * 100}%`,
              }}
              onClick={() => setOpen(open === i ? null : i)}
              onContextMenu={(e) =>
                openMenu(
                  e,
                  boxMenu(a, x, spec, i, () => setOpen(i)),
                )
              }
            >
              {b.scene && <i className="ss-sc">{b.scene}</i>}
              <span>{b.name}</span>
            </button>
          ))}
        </div>
        {box && open != null && (
          <BoxPopup
            key={`${open}:${box.name}`}
            spec={spec}
            i={open}
            put={put}
            error={error}
            onClose={() => {
              setOpen(null);
              setError("");
            }}
          />
        )}
      </div>
      {size}
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          disabled={!more}
          title={more ? undefined : "No room"}
          onClick={() => {
            if (put(more)) setOpen(more!.boxes.length - 1);
          }}
        >
          <Plus size={13} aria-hidden />
          Box
        </button>
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          disabled={!redraft || busy}
          onClick={() => {
            if (!redraft) return;
            setBusy(true);
            setOpen(null);
            redraft()
              .then((s) => put(s))
              .catch((e) => setError(message(e)))
              .finally(() => setBusy(false));
          }}
        >
          <RotateCcw size={13} aria-hidden />
          Redraft
        </button>
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          onClick={() =>
            void askName("Save as layout", "", { max: 40 }).then((name) => {
              if (name)
                void ok(
                  api.POST("/v1/studio/magic/sheet-layouts", {
                    body: { name, spec: bare(spec) as S<"MagicSheetSpec"> },
                  }),
                ).then(done, fail);
            })
          }
        >
          <BookmarkPlus size={13} aria-hidden />
          Save as layout
        </button>
        {error && box == null && <span className="text-[12px] text-bad">{error}</span>}
      </div>
    </section>
  );
}

/** One box (SheetSpec frame 6): name and pose saved as you leave them, sizes and tags at once. */
function BoxPopup({
  spec,
  i,
  put,
  error,
  onClose,
}: {
  spec: SheetSpec;
  i: number;
  put: (s: SheetSpec | undefined) => boolean;
  error: string;
  onClose: () => void;
}) {
  const b = spec.boxes[i];
  const [name, setName] = useState(b.name);
  // a default's {detail} is studio's (the asset's key detail, filled in the prompt): not shown, kept unless edited
  const shown = b.pose.replace("{detail}", "");
  const [pose, setPose] = useState(shown);
  const [word, setWord] = useState("");
  const withBox = (c: Partial<typeof b>): SheetSpec => ({
    ...spec,
    boxes: spec.boxes.map((x, j) => (j === i ? { ...x, ...c } : x)),
  });
  const [taken, setTaken] = useState(false);
  const save = () => {
    const t = name.trim().toLowerCase();
    const clash = spec.boxes.some((x, j) => j !== i && x.name.toLowerCase() === t);
    setTaken(clash);
    if (!clash && (name !== b.name || pose !== shown))
      put(withBox({ name, pose: pose === shown ? b.pose : pose }));
  };
  // main and face are one box's each: turned on here, they leave the box that had them
  const tag = (t: string) => {
    const on = !b.tags.includes(t);
    const one = on && (t === "main" || t === "face");
    put({
      ...spec,
      boxes: spec.boxes.map((x, j) =>
        j === i
          ? { ...x, tags: on ? [...x.tags, t] : x.tags.filter((y) => y !== t) }
          : one
            ? { ...x, tags: x.tags.filter((y) => y !== t) }
            : x,
      ),
    });
  };
  const tags = [...TAGS, ...b.tags.filter((t) => !TAGS.includes(t))];
  const sizes = (n: "Width" | "Height") => (
    <div className="fld">
      <span className="lb">{n}</span>
      <div className="seg sm" role="group" aria-label={n}>
        {FRACTIONS.map((f, k) => {
          const next = n === "Width" ? setWidth(spec, i, f) : setHeight(spec, i, f);
          return (
            <button
              key={f}
              type="button"
              aria-pressed={same(n === "Width" ? b.w : b.h, f)}
              disabled={!next}
              onClick={() => put(next)}
            >
              {FRACTION_LABEL[k]}
            </button>
          );
        })}
      </div>
    </div>
  );
  return (
    <div
      className="ss-pop"
      role="dialog"
      aria-label="Box"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        save();
        onClose();
      }}
    >
      <div className="absolute top-2 right-2">
        <button
          type="button"
          aria-label="Close"
          className="grid size-6 place-items-center rounded-md text-t2 hover:text-t1"
          onClick={() => {
            save();
            onClose();
          }}
        >
          <X size={14} aria-hidden />
        </button>
      </div>
      <label className="fld">
        <span className="lb">Name</span>
        <input
          className="in h-8 px-2 text-[12px]"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
      </label>
      <label className="fld">
        <span className="lb">Pose</span>
        <textarea
          className="in min-h-[52px] px-2 py-1.5 text-[12px] leading-[17px]"
          maxLength={300}
          value={pose}
          onChange={(e) => setPose(e.target.value)}
          onBlur={save}
        />
      </label>
      {sizes("Width")}
      {sizes("Height")}
      <div className="fld">
        <span className="lb">Tags</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tags">
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={b.tags.includes(t)}
              className={`ss-tg${b.tags.includes(t) ? " on" : ""}`}
              onClick={() => tag(t)}
            >
              {t}
            </button>
          ))}
          <input
            aria-label="Add a tag"
            placeholder="+ word"
            maxLength={24}
            className="ss-tg ss-word"
            value={word}
            onChange={(e) => setWord(e.target.value.toLowerCase())}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const w = word.trim();
              if (TAG.test(w) && !b.tags.includes(w)) tag(w);
              setWord("");
            }}
          />
        </div>
      </div>
      {(taken || error) && (
        <span className="text-[12px] text-bad">{taken ? "Name taken" : error}</span>
      )}
      <div>
        <button
          type="button"
          className="danger"
          disabled={spec.boxes.length < 2}
          onClick={() => {
            if (put(removeBox(spec, i))) onClose();
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}
