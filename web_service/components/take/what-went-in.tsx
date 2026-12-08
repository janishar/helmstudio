"use client";
// Plan 54 and 56, What went in (docs/mock/StoryboardPanels.dc.html frame 7, Gallery2.dc.html frame 8; plan 62 P3,
// RedesignTakeDialogs G12): the shared dialog every screen opens on a take (TakeDialogs): its picture, name and line,
// then Prompt and Lyrics (each with Copy), Inputs (the input thumbs, template, host, LoRAs, size · seed, render time,
// song) and Made from; Copy all and Reuse settings at the foot. A Magic block with no take yet: Model reads, what it
// would send (the agent view's `reads`), else its prompt.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";
import { api, message, ok, type S } from "@/lib/api";
import { renderTime } from "@/lib/runs";
import { metaLine, sizeSeed, songLine, soundOf, templateLine } from "@/lib/takes";
import { Modal, Skeleton } from "@/components/kit";
import { Thumb } from "@/components/media";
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
  // the song's BPM and key (its length is in the line above)
  const song = t && soundOf(t) === "music" ? songLine(t).split(" · ").slice(1).join(" · ") : "";
  const rows: [string, string][] = [
    ...(m ? [["Template", templateLine(m)] as [string, string]] : []),
    ...(m?.host ? [["Host", m.host] as [string, string]] : []),
    ...(m
      ? [
          [
            "LoRAs",
            m.loras?.length
              ? m.loras.map((l) => `${l.name} · ${l.strength.toFixed(2)}`).join("\n")
              : "—",
          ] as [string, string],
        ]
      : []),
    ...(t && sizeSeed(t)
      ? [[m?.seed != null ? "Size · seed" : "Size", sizeSeed(t)] as [string, string]]
      : []),
    ...(m?.render_s != null ? [["Render time", renderTime(m.render_s)] as [string, string]] : []),
    ...(song ? [["Song", song] as [string, string]] : []),
  ];
  const all = [
    title,
    text && `Prompt\n${text}`,
    lyrics && `Lyrics\n${lyrics}`,
    ...rows.map(([k, v]) => `${k}: ${v}`),
  ]
    .filter(Boolean)
    .join("\n\n");
  const session = t?.session_id ? `s=${encodeURIComponent(t.session_id)}&` : "";
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width="w-[min(94vw,560px)]"
      heading={
        <span className="flex min-w-0 items-center gap-3">
          {t && t.kind !== "audio" && (
            <Thumb
              take={t}
              badge={false}
              className="size-16 shrink-0"
              imgClassName="size-16 rounded-field object-cover"
            />
          )}
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{take ? title : "Model reads"}</span>
            {t && (
              <span className="mono text-meta font-normal text-t2">
                {metaLine(t).split(" · ").slice(0, 2).join(" · ")}
              </span>
            )}
          </span>
        </span>
      }
      foot={
        got && !("error" in got)
          ? {
              cancel: false,
              actions: (
                <>
                  <CopyAll text={all} />
                  {m && t && (
                    <Link
                      href={`/?${session}reuse=${encodeURIComponent(t.id)}`}
                      className="key flex items-center"
                      onClick={onClose}
                    >
                      Reuse settings
                    </Link>
                  )}
                </>
              ),
            }
          : undefined
      }
    >
      <div className="flex max-h-[min(64vh,600px)] flex-col gap-3 overflow-y-auto">
        {!got && <Skeleton rows={7} label="Reading" />}
        {got && "error" in got && <span className="text-meta text-bad">{got.error}</span>}
        {text && (
          <section className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <h3 className="heading m-0">Prompt</h3>
              <CopyKey text={text} what="prompt" />
            </div>
            <p
              className={`m-0 cursor-pointer text-ui break-words whitespace-pre-line ${long ? "" : "line-clamp-3"}`}
              onClick={() => setLong((x) => !x)}
            >
              {text}
            </p>
          </section>
        )}
        {lyrics && (
          <section className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <h3 className="heading m-0">Lyrics</h3>
              <CopyKey text={lyrics} what="lyrics" />
            </div>
            <p className="m-0 max-h-40 overflow-y-auto rounded-field bg-inset px-3 py-2.5 text-ui break-words whitespace-pre-line">
              {lyrics}
            </p>
          </section>
        )}
        {got && "reads" in got && <Inputs sent={got.reads.sent} />}
        {t && <Inputs sent={m?.sent} />}
        {rows.map(([k, v]) => (
          <Row key={k} label={k} value={v} />
        ))}
        {!!t?.parents?.length && (
          <div className="flex items-center gap-3 text-ui">
            <span className="w-20 shrink-0">Made from</span>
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
      className="chip bevel grid size-7 shrink-0 place-items-center rounded-lg p-0"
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

/** Copy all (G12): the name, prompt, lyrics and inputs as text. */
function CopyAll({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ghost h-key"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      {done ? "Copied" : "Copy all"}
    </button>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2.5 text-ui">
      <span>{label}</span>
      <span className="mono text-right text-meta break-words whitespace-pre-line text-t2">
        {value}
      </span>
    </div>
  );
}
