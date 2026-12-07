"use client";
// The Look book (API 1.127, plan 51 phase 2; docs/mock/Preproduction.dc.html frames 1 and 5): the board tools' Look
// chip (its colours in it; right-click: the Look menu) and its panel: mood pictures (6, the key marked; + from the
// Gallery), 5 colours (filled from the pictures, each editable), the style words, From Looks, and the blocks a change
// put out of date with Run them.
import { useEffect, useRef, useState } from "react";
import { Download, Palette, Plus, X } from "lucide-react";
import { Skeleton, EmptyState, Modal } from "@/components/kit";
import { TextArea } from "@/components/expand-text";
import { openMenu, type MenuItem } from "@/components/context-menu";
import { ItemButton } from "@/components/item-button";
import { lookMenu, lookTarget, moodMenu, type Act } from "@/components/magic/menus";
import { lookKey, lookParts, statusOf, type LookBook } from "@/lib/magic";
import { colourName, lookFromLibrary, picturePalette } from "@/lib/magic-look";
import { reloadLibrary, useLibrary } from "@/lib/library";

const EMPTY: LookBook = { words: "", palette: [], pictures: [] };

/** The board's Look chip: "Look" and its colours; a click opens the panel, a right-click the Look menu. */
export function LookChip({ act: a, item }: { act: Act; item: MenuItem }) {
  const l = a.doc.look_book;
  return (
    <ItemButton
      item={item}
      size={13}
      className={`chip bevel ${l ? "on" : ""}`}
      title="The board's look"
      glyph={<Palette size={13} aria-hidden />}
      toggle="none"
      onContextMenu={(e) => openMenu(e, lookMenu(a))}
      after={l?.palette.map((c) => (
        <i
          key={c.hex + c.name}
          aria-hidden
          className="inline-block h-2.5 w-2.5 rounded-[3px]"
          style={{ background: c.hex }}
        />
      ))}
    />
  );
}

/** The blocks the Look reaches that are out of date (a Look change turns them so). */
export function lookStale(a: Act): string[] {
  const d = a.doc;
  return d.blocks
    .filter((b) => {
      const p = lookParts(d, b);
      return (p.words || p.palette || p.key) && statusOf(d, b, a.takes).s === "old";
    })
    .map((b) => b.id);
}

export function LookPanel({
  act: a,
  open,
  block,
  importing,
  onImporting,
  onClose,
}: {
  act: Act;
  open: boolean;
  /** API 1.127 (Own Look): a block's or scene's own Look in place of the board's */
  block?: string;
  /** From Looks shown in place of the Look */
  importing: boolean;
  onImporting: (on: boolean) => void;
  onClose: () => void;
}) {
  const target = lookTarget(a, block);
  const l = target.l ?? EMPTY;
  const put = target.put;
  const board = a.doc.look_book;
  // the words being typed, kept until blur; a Look changed elsewhere (undo, the Assistant) shows its own
  const [words, setWords] = useState(l.words);
  const [was, setWas] = useState(l.words);
  if (was !== l.words) {
    setWas(l.words);
    setWords(l.words);
  }
  // the colours from the pictures once they can be read, while the Look has none
  const tried = useRef("");
  useEffect(() => {
    const urls = l.pictures.map((t) => a.takes[t]?.url).filter((u): u is string => !!u);
    const sig = l.pictures.join();
    if (!open || l.palette.length || !urls.length || tried.current === sig) return;
    tried.current = sig;
    void picturePalette(urls).then((palette) => palette.length && put({ ...l, palette }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, l.pictures, l.palette.length, a.takes]);
  const stale = target.b ? [] : lookStale(a);
  const key = lookKey(l);
  const addPictures = () =>
    a.gallery?.({
      kind: "image",
      max: 6 - l.pictures.length,
      title: "Mood pictures",
      onPick: (ts) =>
        put({ ...l, pictures: [...new Set([...l.pictures, ...ts.map((t) => t.id)])].slice(0, 6) }),
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        importing ? "From Looks" : target.b ? `${target.b.name.split(" · ")[0]} · own look` : "Look"
      }
      back={importing ? () => onImporting(false) : undefined}
      width="w-[min(94vw,400px)]"
    >
      {importing ? (
        <FromLooks
          onPick={(item) => {
            put(lookFromLibrary(item, target.l));
            onImporting(false);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex justify-end gap-1.5">
            {target.b && board && (
              <button type="button" className="chip sm bevel" onClick={() => put(board)}>
                Copy board&apos;s
              </button>
            )}
            <button type="button" className="chip sm bevel" onClick={() => onImporting(true)}>
              <Download size={13} aria-hidden />
              From Looks
            </button>
          </div>
          <section className="flex flex-col gap-1.5" aria-label="Mood">
            <h3 className="m-0 text-[12px] font-semibold text-t2">
              Mood · {l.pictures.length} of 6
            </h3>
            <div className="grid grid-cols-3 gap-1.5">
              {l.pictures.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-label={t === key ? "Key picture" : "Mood picture"}
                  title={t === key ? "Key: the one sent to models" : "Click: make it the key"}
                  className={`relative aspect-[16/10] rounded-[9px] bg-s3 bg-cover bg-center ${t === key ? "shadow-[0_0_0_2px_var(--a1)]" : ""}`}
                  style={a.takes[t]?.art ? { backgroundImage: a.takes[t]!.art } : undefined}
                  onClick={() => t !== key && put({ ...l, key: t })}
                  onContextMenu={(e) => openMenu(e, moodMenu(a, t, block))}
                >
                  {t === key && (
                    <i className="absolute left-1 top-1 rounded bg-a1 px-1.5 text-[11px] font-semibold not-italic leading-[14px] text-on1">
                      Key
                    </i>
                  )}
                </button>
              ))}
              {l.pictures.length < 6 && (
                <button
                  type="button"
                  aria-label="Add mood pictures"
                  disabled={!a.gallery}
                  className="grid aspect-[16/10] place-items-center rounded-[9px] bg-s3 text-t2 shadow-[inset_0_0_0_1.5px_var(--dash)]"
                  onClick={addPictures}
                >
                  <Plus size={18} aria-hidden />
                </button>
              )}
            </div>
          </section>
          <section className="flex flex-col gap-1.5" aria-label="Colours">
            <h3 className="m-0 text-[12px] font-semibold text-t2">Colours</h3>
            <div className="flex gap-1.5">
              {l.palette.map((c, i) => (
                <span key={i} className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="relative">
                    <input
                      type="color"
                      aria-label={`Colour ${i + 1}`}
                      className="h-[34px] w-full cursor-pointer rounded-lg border-0 bg-transparent p-0"
                      value={c.hex}
                      onChange={(e) =>
                        put({
                          ...l,
                          palette: l.palette.map((x, j) =>
                            j === i ? { hex: e.target.value, name: colourName(e.target.value) } : x,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      aria-label={`Remove ${c.name}`}
                      className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-s5 text-t2"
                      onClick={() => put({ ...l, palette: l.palette.filter((_, j) => j !== i) })}
                    >
                      <X size={10} aria-hidden />
                    </button>
                  </span>
                  <input
                    aria-label={`Colour ${i + 1} name`}
                    className="mono min-w-0 bg-transparent text-[11px] text-t2"
                    defaultValue={c.name}
                    key={c.name}
                    maxLength={24}
                    onBlur={(e) => {
                      const name = e.target.value.trim();
                      if (name && name !== c.name)
                        put({
                          ...l,
                          palette: l.palette.map((x, j) => (j === i ? { ...x, name } : x)),
                        });
                    }}
                  />
                </span>
              ))}
              {l.palette.length < 5 && (
                <button
                  type="button"
                  aria-label="Add a colour"
                  className="grid h-[34px] flex-1 place-items-center rounded-lg bg-s3 text-t2"
                  onClick={() =>
                    put({ ...l, palette: [...l.palette, { hex: "#808080", name: "grey" }] })
                  }
                >
                  <Plus size={14} aria-hidden />
                </button>
              )}
            </div>
          </section>
          <section className="flex flex-col gap-1.5" aria-label="Style">
            <h3 className="m-0 text-[12px] font-semibold text-t2">Style</h3>
            <TextArea
              expand="Style"
              aria-label="Style words"
              className="in min-h-[77px] rounded-xl px-3 py-2 text-[13px] leading-[19px]"
              maxLength={400}
              placeholder="35 mm film, low-key light, soft grain"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              onBlur={() => words !== l.words && put({ ...l, words })}
            />
            <span className="mono self-end text-[11px] text-t2">{[...words].length} / 400</span>
          </section>
          {stale.length > 0 && (
            <div role="status" className="warnrow flex items-center gap-2.5 text-[12px]">
              Look changed · {stale.length} out of date
              <span className="grow" />
              <button
                type="button"
                className="chip sm"
                disabled={!!a.runOff}
                title={a.runOff}
                onClick={() => a.run(stale)}
              >
                Run them
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/** The library's Looks; one picked fills the board's words and pictures, as a copy. */
function FromLooks({
  onPick,
}: {
  onPick: (item: NonNullable<ReturnType<typeof useLibrary>>[number]) => void;
}) {
  const lib = useLibrary();
  useEffect(() => void reloadLibrary(), []);
  const looks = (lib ?? []).filter(
    (x) => x.kind === "look" && (x.text.trim() || x.images.length || x.from_take_id),
  );
  return (
    <div
      role="listbox"
      aria-label="Looks"
      className="grid max-h-[60dvh] grid-cols-2 gap-2 overflow-y-auto p-0.5"
    >
      {lib === null && (
        <div className="col-span-full">
          <Skeleton n={4} />
        </div>
      )}
      {lib && !looks.length && (
        <div className="col-span-full">
          <EmptyState>No looks</EmptyState>
        </div>
      )}
      {looks.map((x) => (
        <button
          key={x.id}
          type="button"
          role="option"
          aria-selected={false}
          className="flex flex-col gap-1 rounded-xl bg-s2 p-2 text-left text-[12px]"
          onClick={() => onPick(x)}
        >
          <span
            className="aspect-[16/10] w-full rounded-lg bg-s3 bg-cover bg-center"
            style={x.thumb_url ? { backgroundImage: `url("${x.thumb_url}")` } : undefined}
          />
          <b className="truncate">{x.name}</b>
        </button>
      ))}
    </div>
  );
}
