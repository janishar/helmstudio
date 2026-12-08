"use client";
// Plan 54 and 56, What went in (docs/mock/StoryboardPanels.dc.html frame 7, Gallery2.dc.html frame 8): the shared
// dialog every screen opens on a take (TakeDialogs): its Made with (the prompt, the Inputs row, template, LoRAs, size ·
// seed, render time, Made from); a Magic block with no take yet: Model reads, what it would send (the agent view's
// `reads`), else its prompt.
import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { api, message, ok, type S } from "@/lib/api";
import { renderTime } from "@/lib/runs";
import { sizeSeed, templateLine } from "@/lib/takes";
import { Modal } from "@/components/kit";
import { Inputs } from "@/components/gallery/inputs";
import { RefThumbs } from "@/components/create/refs";

type Got =
  | { take: S<"Take"> }
  | { reads: { prompt: string; sent: { take_id: string; tag: string }[] } }
  | { error: string };

export function WhatWentIn({
  board,
  block,
  title,
  take,
  prompt,
  onClose,
  onTake,
}: {
  /** a Magic block's board and id: what it would send, with no take */
  board?: string;
  block?: string;
  /** the take's, block's or panel's name */
  title: string;
  /** the take; absent: none yet */
  take?: string;
  /** its own prompt, shown when studio has no reads for it */
  prompt?: string;
  onClose: () => void;
  /** a Made from thumb picked */
  onTake?: (t: S<"Take">) => void;
}) {
  const [got, setGot] = useState<Got | null>(null);
  const [long, setLong] = useState(false);
  useEffect(() => {
    let stop = false;
    const done = (g: Got) => !stop && setGot(g);
    const fail = (e: unknown) => done({ error: message(e) });
    if (take)
      ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: take } } })).then(
        (t) => done({ take: t }),
        fail,
      );
    else if (board && block)
      ok(
        api.GET("/v1/studio/magic/boards/{board_id}", {
          params: { path: { board_id: board }, query: { view: "agent" } },
        }),
      ).then((v) => {
        const r = (v as unknown as S<"MagicAgentView">).blocks.find((b) => b.id === block)?.reads;
        done({
          reads: {
            prompt: r?.prompt ?? prompt ?? "",
            sent: (r?.refs ?? []).flatMap((x) =>
              x.take_id ? [{ take_id: x.take_id, tag: x.tag }] : [],
            ),
          },
        });
      }, fail);
    return () => {
      stop = true;
    };
  }, [board, block, take, prompt]);
  const t = got && "take" in got ? got.take : null;
  const m = t?.made_with;
  const text = got && "reads" in got ? got.reads.prompt : m?.prompt;
  // the song's lyrics as sent (a music pack's `<node>.lyrics`), when it had any
  const lyrics = Object.entries(m?.inputs ?? {}).find(
    ([k, v]) => k.endsWith(".lyrics") && typeof v === "string" && v.trim(),
  )?.[1] as string | undefined;
  return (
    <Modal open onClose={onClose} title={title} width="w-[min(92vw,420px)]">
      <div className="flex flex-col gap-1.5">
        <h3 className="heading m-0">{take ? "Made with" : "Model reads"}</h3>
        {!got && <span className="text-[12px] text-t2">Reading…</span>}
        {got && "error" in got && <span className="text-[12px] text-bad">{got.error}</span>}
        {text && (
          <div className="flex items-start gap-1.5">
            <p
              className={`m-0 flex-1 cursor-pointer text-[13px] break-words whitespace-pre-line ${long ? "" : "line-clamp-3"}`}
              onClick={() => setLong((x) => !x)}
            >
              {text}
            </p>
            <CopyKey text={text} what="prompt" />
          </div>
        )}
        {lyrics && (
          <>
            <div className="mt-1 flex items-center justify-between">
              <h3 className="heading m-0">Lyrics</h3>
              <CopyKey text={lyrics} what="lyrics" />
            </div>
            <p className="m-0 max-h-48 overflow-y-auto rounded-lg bg-s1 p-2 text-[13px] break-words whitespace-pre-line">
              {lyrics}
            </p>
          </>
        )}
        {got && "reads" in got && <Inputs sent={got.reads.sent} />}
        {t && <Inputs sent={m?.sent} />}
        {m && <Row label="Template" value={templateLine(m)} />}
        {!!m?.loras?.length && (
          <Row
            label="LoRAs"
            value={m.loras.map((l) => `${l.name} · ${l.strength.toFixed(2)}`).join("\n")}
          />
        )}
        {t && sizeSeed(t) && (
          <Row label={m?.seed != null ? "Size · seed" : "Size"} value={sizeSeed(t)} />
        )}
        {m?.render_s != null && <Row label="Render time" value={renderTime(m.render_s)} />}
        {!!t?.parents?.length && (
          <div className="flex justify-between gap-2.5 text-[13px]">
            <span>Made from</span>
            <RefThumbs ids={t.parents} onPick={(x) => onTake?.(x)} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Copy to the clipboard; a tick for 1.5 s once copied (in a fold's head it does not toggle the fold). */
export function CopyKey({ text, what }: { text: string; what: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="chip bevel grid size-7 shrink-0 place-items-center rounded-lg"
      aria-label={`Copy ${what}`}
      title={done ? "Copied" : "Copy"}
      onClick={(e) => {
        e.preventDefault();
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
    </button>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2.5 text-[13px]">
      <span>{label}</span>
      <span className="mono text-right text-[12px] break-words whitespace-pre-line text-t2">
        {value}
      </span>
    </div>
  );
}
