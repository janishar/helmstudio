"use client";
// Plan 56, take dialogs everywhere: What went in and Compare with original, mounted once (TakeDialogs in the shell),
// opened from any screen's take menu through takeActions (Gallery, Create, Magic, Timeline, batch review).
import { useSyncExternalStore } from "react";
import { Columns2, FileText } from "lucide-react";
import type { S } from "@/lib/api";
import { useTakes } from "@/lib/take-cache";
import { isUpscaled, UPSCALE_WORKFLOWS } from "@/lib/upscale";
import { isRevoiced, REVOICE_WORKFLOWS } from "@/lib/revoice";
import { Modal } from "@/components/kit";
import type { MenuItem } from "@/components/context-menu";
import { Wipe } from "@/components/create/compare";
import { WhatWentIn } from "@/components/take/what-went-in";

type Take = S<"Take">;

/** What is open: What went in on a take (or a Magic block with none yet), or a take against its original. */
export type TakeDialog =
  | { title: string; went?: string; board?: string; block?: string; prompt?: string }
  | { title: string; compare: string; original: string };

let open: TakeDialog | null = null;
const subs = new Set<() => void>();
export function openTakeDialog(d: TakeDialog | null) {
  open = d;
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** The host: once, at the app root. */
export function TakeDialogs() {
  const d = useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
  if (!d) return null;
  const close = () => openTakeDialog(null);
  return "compare" in d ? (
    <CompareOriginal key={d.compare} take={d.compare} original={d.original} onClose={close} />
  ) : (
    <WhatWentIn
      key={`${d.went} ${d.block}`}
      take={d.went}
      board={d.board}
      block={d.block}
      title={d.title}
      prompt={d.prompt}
      onClose={close}
      onTake={(t) => openTakeDialog({ went: t.id, title: t.title })}
    />
  );
}

/** A take as each screen holds it: a Take, a Timeline take, a Magic take, or a bare id (a batch candidate). */
export type TakeRef = {
  id: string;
  title?: string;
  kind?: string;
  source?: string;
  made_with?: { workflow_id?: string | null } | null;
  workflow_id?: string | null;
  parents?: string[];
  upscale_of?: string;
  revoice_of?: string;
  /** a Magic take's upscale source */
  of?: string;
};

const MADE_FROM = [...UPSCALE_WORKFLOWS, ...REVOICE_WORKFLOWS];

/** The take it was made from when it is a version of it (upscaled, revoiced, edited); never on audio. */
export function originalOf(t: TakeRef): string | undefined {
  if (t.kind === "audio") return undefined;
  const of = t.upscale_of ?? t.revoice_of ?? t.of;
  if (of) return of;
  const w = t.made_with?.workflow_id ?? "";
  return t.source === "tool" || MADE_FROM.includes(w) ? t.parents?.[0] : undefined;
}

/** Made by a run (What went in has something to show): a bare id is taken as made. */
const made = (t: TakeRef) =>
  t.made_with !== undefined ? !!t.made_with : t.workflow_id !== undefined ? !!t.workflow_id : true;

/** A take's two rows, each only when it applies; `went` replaces What went in's (the Gallery's own panel). */
export function takeActions(t: TakeRef, o: { went?: () => void } = {}): MenuItem[] {
  const title = t.title ?? "Take";
  const original = originalOf(t);
  const rows: (MenuItem | false | undefined)[] = [
    made(t) && {
      id: "take.what_went_in",
      label: "What went in",
      icon: FileText,
      onPick: o.went ?? (() => openTakeDialog({ went: t.id, title })),
    },
    !!original && {
      id: "take.compare_original",
      label: "Compare with original",
      icon: Columns2,
      onPick: () => openTakeDialog({ compare: t.id, original, title }),
    },
  ];
  return rows.filter((x): x is MenuItem => !!x);
}

/** The same rows as chips (a panel, the clip inspector). */
export function TakeButtons({ items }: { items: MenuItem[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((x) => {
        const Icon = x.icon;
        return (
          <button key={x.id} type="button" className="chip h-8" onClick={x.onPick}>
            {Icon && <Icon size={14} aria-hidden />}
            {x.label}
          </button>
        );
      })}
    </div>
  );
}

const markOf = (t: Take) =>
  isUpscaled(t) ? "Upscaled" : isRevoiced(t) ? "Revoiced" : t.source === "tool" ? "Edited" : "Take";
const sized = (name: string, t: Take) =>
  t.width && t.height ? `${name} · ${t.width} × ${t.height}` : name;

/** Compare with original: the A/B wipe, the original left, both in step with one play/pause. */
function CompareOriginal({
  take,
  original,
  onClose,
}: {
  take: string;
  original: string;
  onClose: () => void;
}) {
  const get = useTakes([take, original]);
  const [t, o] = [get(take), get(original)];
  return (
    <Modal open onClose={onClose} title="Compare with original" width="w-[min(94vw,960px)]">
      {t && o ? (
        <div className="flex h-[min(70vh,640px)] flex-col">
          <Wipe a={o} b={t} aLabel={sized("Original", o)} bLabel={sized(markOf(t), t)} synced />
        </div>
      ) : (
        <span className="text-[12px] text-t2">
          {t === null || o === null ? "Not found" : "Reading…"}
        </span>
      )}
    </Modal>
  );
}
