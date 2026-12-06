"use client";
// Change… on a Code shot (plan 60, API 1.138; MagicCodeShots frame 4): one line for the writer, its token guess on the
// key (POST …/blocks/{block}/code-edit with plan), and Change makes the edited take on the same block. Re-render… is
// the take's code rendered again at the block's settings (POST …/takes/{take_id}/code-edit, no change: 0 tokens).
import { useState } from "react";
import { api, message, ok, type S } from "@/lib/api";
import { Modal } from "@/components/kit";
import { usePlan } from "@/components/create/code";
import { costText } from "@/lib/code";

export type Changing = { block: string; name: string; take?: string; rerender?: boolean };

export function CodeChangeDialog({
  changing: c,
  onEdit,
  onClose,
}: {
  changing: Changing | null;
  /** the board's code-edit (use-board codeEdit): a plan with `plan`, else the new run's id */
  onEdit: (block: string, body: S<"MagicCodeEdit">) => Promise<S<"RunPlan"> | string>;
  onClose: () => void;
}) {
  return (
    <Modal
      open={!!c}
      onClose={onClose}
      title={c ? `${c.rerender ? "Re-render" : "Change"} · ${c.name}` : "Change"}
      width="w-[min(94vw,520px)]"
    >
      {c && (
        <Body key={`${c.block}:${c.take}:${c.rerender}`} c={c} onEdit={onEdit} onClose={onClose} />
      )}
    </Modal>
  );
}

function Body({
  c,
  onEdit,
  onClose,
}: {
  c: Changing;
  onEdit: (block: string, body: S<"MagicCodeEdit">) => Promise<S<"RunPlan"> | string>;
  onClose: () => void;
}) {
  const [change, setChange] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const body = !c.rerender && change.trim() ? { take: c.take, change: change.trim() } : null;
  const plan = usePlan(body, (b) => onEdit(c.block, { ...b, plan: true }) as Promise<S<"RunPlan">>);
  const line = plan?.error ?? (plan?.plan?.code ? costText(plan.plan.code) : "");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      if (c.rerender)
        // the take route on a take still on its Code shot is a board re-render (its new take joins the block)
        await ok(
          api.POST("/v1/studio/takes/{take_id}/code-edit", {
            params: { path: { take_id: c.take! } },
            body: {},
          }),
        );
      else await onEdit(c.block, { ...(c.take && { take: c.take }), change: change.trim() });
      onClose();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && (c.rerender || change.trim())) void go();
      }}
    >
      {!c.rerender && (
        <input
          autoFocus
          aria-label="Change"
          placeholder="What to change"
          maxLength={2000}
          value={change}
          onChange={(e) => setChange(e.target.value)}
          className="h-11 rounded-[10px] border-0 bg-s1 px-2.5 text-[14px] text-t1 outline-0 placeholder:text-t2"
        />
      )}
      {error && (
        <p role="alert" className="m-0 text-[12px] text-bad">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className="h-9 rounded-[10px] px-3.5 text-[13px] font-medium text-t2"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="key flex h-11 flex-col items-center justify-center rounded-xl px-4 text-[13px] leading-4"
          disabled={busy || (!c.rerender && !change.trim())}
        >
          {c.rerender ? "Re-render" : "Change"}
          <small className="font-normal opacity-75">{c.rerender ? "0 tokens" : line}</small>
        </button>
      </div>
    </form>
  );
}
