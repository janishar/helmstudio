"use client";
// Plan 54, What went in on a panel or a shot (docs/mock/StoryboardPanels.dc.html frame 7): its take's Made with (the
// prompt, the Inputs row, template, size · seed, render time); with no take yet, Model reads: what it would send
// (the agent view's `reads`), else its prompt.
import { useEffect, useState } from "react";
import { api, message, ok, type S } from "@/lib/api";
import { renderTime } from "@/lib/runs";
import { sizeSeed, templateLine } from "@/lib/takes";
import { Modal } from "@/components/kit";
import { Inputs } from "@/components/gallery/inputs";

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
}: {
  board: string;
  block: string;
  /** the block's or panel's name */
  title: string;
  /** its shown take; absent: none yet */
  take?: string;
  /** its own prompt, shown when studio has no reads for it */
  prompt?: string;
  onClose: () => void;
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
    else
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
  const m = got && "take" in got ? got.take.made_with : null;
  const text = got && "reads" in got ? got.reads.prompt : m?.prompt;
  return (
    <Modal open onClose={onClose} title={title} width="w-[min(92vw,420px)]">
      <div className="flex flex-col gap-1.5">
        <h3 className="heading m-0">{take ? "Made with" : "Model reads"}</h3>
        {!got && <span className="text-[12px] text-t2">Reading…</span>}
        {got && "error" in got && <span className="text-[12px] text-bad">{got.error}</span>}
        {text && (
          <p
            className={`m-0 cursor-pointer text-[13px] break-words whitespace-pre-line ${long ? "" : "line-clamp-3"}`}
            onClick={() => setLong((x) => !x)}
          >
            {text}
          </p>
        )}
        {got && "reads" in got && <Inputs sent={got.reads.sent} />}
        {got && "take" in got && <Inputs sent={m?.sent} />}
        {m && <Row label="Template" value={templateLine(m)} />}
        {got && "take" in got && sizeSeed(got.take) && (
          <Row label={m?.seed != null ? "Size · seed" : "Size"} value={sizeSeed(got.take)} />
        )}
        {m?.render_s != null && <Row label="Render time" value={renderTime(m.render_s)} />}
      </div>
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2.5 text-[13px]">
      <span>{label}</span>
      <span className="mono text-right text-[12px] break-words text-t2">{value}</span>
    </div>
  );
}
