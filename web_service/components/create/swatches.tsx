"use client";
// A palette as colour swatches (plan 77, docs/mock/IdeogramOptions.dc.html I4): each a 26 px dot, its hex on hover
// with × to remove, its right-click menu Copy hex · Remove; `+` opens the system colour picker (on the Mac its Colours
// panel has an eyedropper); From image adds the take on the stage's 5 main colours to the free slots. At most the
// param's max (16): then `+` and From image are off. No hex typing (owner, 2026-12-11).
import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, Plus, X } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { addColours, imageColours, nudge, swatchKey, swatchMenu } from "@/lib/swatches";
import type { Field, Raw, Update } from "@/lib/workflow";

const DOT = "size-[26px] shrink-0 rounded-full";
const RING = "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t1)_28%,transparent)]";

/** The swatches' colours as the form holds them. */
export const swatchHexes = (f: Field, raw: Raw | undefined) => {
  const k = swatchKey(f.param) ?? "hex";
  const rows = Array.isArray(raw) ? raw : Array.isArray(f.initial) ? f.initial : [];
  return (rows as Record<string, unknown>[]).map((r) => String(r[k] ?? ""));
};

export function Swatches({
  f,
  raw,
  error,
  onChange,
  image,
}: {
  f: Field;
  raw: Raw | undefined;
  error?: string;
  onChange: (key: string, u: Update) => void;
  /** the image From image reads (the take on the stage); absent: From image is off */
  image?: string;
}) {
  const k = swatchKey(f.param) ?? "hex";
  const list = swatchHexes(f, raw);
  const max = f.param.max ?? 16;
  const full = list.length >= max;
  const picker = useRef<HTMLInputElement>(null);
  const [fresh, setFresh] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const set = (hs: string[], added: string[] = []) => {
    setFresh(added);
    onChange(
      f.key,
      hs.map((h) => ({ [k]: h })),
    );
  };
  // the picker's `change` (its window closed on a colour), not `input` (every move of the wheel)
  const latest = useRef({ list, set, max });
  useEffect(() => {
    latest.current = { list, set, max };
  });
  useEffect(() => {
    const el = picker.current;
    const pick = () => {
      const { list, set, max } = latest.current;
      if (!el) return;
      set(addColours(list, [el.value], max));
      el.value = nudge(el.value);
    };
    el?.addEventListener("change", pick);
    return () => el?.removeEventListener("change", pick);
  }, []);
  const fromImage = async () => {
    if (!image) return;
    setReading(true);
    try {
      const got = await imageColours(image);
      const next = addColours(latest.current.list, got, max);
      set(next, next.slice(latest.current.list.length));
    } finally {
      setReading(false);
    }
  };
  const remove = (i: number) => set(list.filter((_, j) => j !== i));
  return (
    <div className="flex flex-col gap-2">
      <div
        role="list"
        aria-label={f.param.label ?? f.param.name}
        className="flex flex-wrap items-center gap-2"
      >
        {list.map((h, i) => (
          <span
            key={`${h}-${i}`}
            role="listitem"
            tabIndex={0}
            aria-label={h}
            className={`group relative ${DOT} ${RING} outline-none focus-visible:ring-2 focus-visible:ring-a1 ${
              fresh.includes(h) ? "ring-[1.5px] ring-a1 ring-offset-2 ring-offset-s1" : ""
            }`}
            style={{ background: h }}
            onContextMenu={(e) =>
              openMenu(
                e,
                swatchMenu(h, () => remove(i)),
              )
            }
            onKeyDown={(e) => (e.key === "Delete" || e.key === "Backspace") && remove(i)}
          >
            <span
              role="tooltip"
              className="pointer-events-none absolute bottom-8 left-1/2 z-10 hidden -translate-x-1/2 rounded-lg bg-t1 px-2 py-1 font-mono text-[11px] whitespace-nowrap text-panel group-hover:block group-focus-visible:block"
            >
              {h}
            </span>
            <button
              type="button"
              aria-label={`Remove ${h}`}
              className="absolute -top-1.5 -right-1.5 hidden size-[15px] place-items-center rounded-full bg-t1 text-panel group-hover:grid group-focus-visible:grid"
              onClick={() => remove(i)}
            >
              <X size={10} strokeWidth={3} aria-hidden />
            </button>
          </span>
        ))}
        <button
          type="button"
          aria-label="Add colour"
          disabled={full}
          title={full ? `${max} at most` : undefined}
          className={`${DOT} grid place-items-center border-[1.5px] border-dashed border-dash text-t2 hover:text-t1 disabled:opacity-40`}
          onClick={() => {
            const el = picker.current;
            if (!el) return;
            if (typeof el.showPicker === "function") el.showPicker();
            else el.click();
          }}
        >
          <Plus size={13} aria-hidden />
        </button>
        <input
          ref={picker}
          type="color"
          tabIndex={-1}
          aria-hidden
          className="sr-only"
          defaultValue="#808080"
        />
        <button
          type="button"
          disabled={full || !image || reading}
          title={!image ? "No take" : full ? `${max} at most` : undefined}
          className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-s3 px-2.5 text-[12px] font-medium text-t1 hover:bg-s5 disabled:opacity-40"
          onClick={fromImage}
        >
          <ImageIcon size={13} aria-hidden />
          From image
        </button>
      </div>
      {full && <p className="m-0 text-[12px] text-t2">{max} at most</p>}
      {error && (
        <p role="alert" className="m-0 text-[12px] text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
