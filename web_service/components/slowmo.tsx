"use client";
// Slow-mo (API 1.168, plan 79; board docs/mock/SlowmoFill.dc.html SF1, SF2, SF6, SF9, SF10): the popup a change that
// slows a video clip or block opens before anything is committed (Repeat frames, RIFE preselected, GIMM-VFI · Best;
// a plain drag first asks Slow-mo or today's Black / Keep), and the confirm of a version's delete and Delete unused.
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { Modal, ModelsLink } from "@/components/kit";
import { message } from "@/lib/api";
import {
  fillPlan,
  modelLine,
  rateWords,
  rememberGroup,
  rememberPick,
  startPick,
  lastGroup,
  type FillPick,
  type FillPlan,
} from "@/lib/slowmo";

export type SlowmoAsk = {
  /** "Shot 2" */
  shot: string;
  /** the rate it will play at (< 1) */
  rate: number;
  takeId: string;
  span: { in: number; out: number; frames: number; fps: number };
  /** a plain drag's other group: "Black" (Magic) or "Keep 5.0 s" (the Timeline) */
  other?: string;
};
export type SlowmoAnswer = { group: "slowmo" | "other"; pick: FillPick };

export function SlowmoDialog({
  ask,
  onCancel,
  onDone,
}: {
  ask: SlowmoAsk;
  onCancel: () => void;
  onDone: (a: SlowmoAnswer) => void;
}) {
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [error, setError] = useState("");
  const [pick, setPick] = useState<FillPick>(() => startPick(null));
  const [group, setGroup] = useState<"slowmo" | "other">(() =>
    ask.other ? lastGroup() : "slowmo",
  );
  useEffect(() => {
    let live = true;
    fillPlan(ask.takeId, ask.span)
      .then((p) => {
        if (!live) return;
        setPlan(p);
        setPick(startPick(p));
      })
      .catch((e) => {
        if (!live) return;
        setError(message(e)); // Over 20 s, Not a video…: neither model can fill it
        setPick("repeat");
      });
    return () => {
      live = false;
    };
  }, [ask.takeId, ask.span]);
  const dim = group === "other";
  const done = () => {
    if (ask.other) rememberGroup(group);
    if (!dim) rememberPick(pick);
    onDone({ group, pick });
  };
  const card = (v: FillPick, name: string, tag: "df" | "best" | null) => {
    const line =
      v === "repeat"
        ? { text: "Now", off: false }
        : error
          ? { text: error, off: true }
          : plan
            ? modelLine(plan, v)
            : { text: "", off: false };
    return (
      <button
        key={v}
        type="button"
        className="upm"
        role="radio"
        aria-checked={v === pick}
        aria-disabled={line.off || dim ? true : undefined}
        onClick={() => !line.off && !dim && setPick(v)}
      >
        <b>
          {name}
          {tag && <span className={tag}>{tag === "df" ? "DEFAULT" : "BEST"}</span>}
        </b>
        {line.off ? (
          <span className="why">
            {line.text}
            {line.text === "Not downloaded" && (
              <>
                {" · "}
                <ModelsLink model="vfi" arrow={false} />
              </>
            )}
          </span>
        ) : (
          <span className="stp">{line.text}</span>
        )}
      </button>
    );
  };
  return (
    <Modal
      open
      onClose={onCancel}
      title="Slow-mo"
      heading={
        <span className="flex items-center gap-2.5">
          <span className="sfi" aria-hidden>
            <Clock size={16} />
          </span>
          <span>Slow-mo</span>
          <span className="stp">
            {ask.shot} · {rateWords(ask.rate)}
          </span>
        </span>
      }
      width="w-[min(94vw,600px)]"
      foot={{
        actions: (
          <button type="button" className="key sm" onClick={done} autoFocus>
            {dim ? "Done" : "Fill"}
          </button>
        ),
      }}
    >
      <div
        className="upd flex flex-col gap-3"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) done();
        }}
      >
        {ask.other && (
          <div className="seg w-fit" role="radiogroup" aria-label="Extra length">
            <button type="button" aria-pressed={!dim} onClick={() => setGroup("slowmo")}>
              Slow-mo
            </button>
            <button type="button" aria-pressed={dim} onClick={() => setGroup("other")}>
              {ask.other}
            </button>
          </div>
        )}
        <div className={`sfms ${dim ? "sfdim" : ""}`} role="radiogroup" aria-label="Fill">
          {card("repeat", "Repeat frames", null)}
          {card("rife", "RIFE", "df")}
          {card("gimm", "GIMM-VFI", "best")}
        </div>
      </div>
    </Modal>
  );
}

/** The confirm of Delete version… and Delete unused… (SF6, SF6C): the shared confirm, Delete in coral. */
export function SlowmoConfirm({
  title,
  line,
  onCancel,
  onDelete,
}: {
  title: string;
  line: string;
  onCancel: () => void;
  onDelete: () => void;
}) {
  return (
    <Modal
      open
      onClose={onCancel}
      title={title}
      foot={{
        actions: (
          <button type="button" className="key sm danger" onClick={onDelete}>
            Delete
          </button>
        ),
      }}
    >
      <span className="stp">{line}</span>
    </Modal>
  );
}
