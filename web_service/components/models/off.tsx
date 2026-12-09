"use client";
// Plan 70 (Models: off): the workflows on a model the caller turned off, and CD17's toast for a press refused because
// its model is off (Retry, Reuse settings): "<Title> is off" with Turn on, which turns the model on for the caller
// (DELETE …/off) and does the press again; then "Turned on · <Title>".
import { useEffect, useReducer, useState } from "react";
import { Toast } from "@/components/kit";
import { api, message, ok, type S } from "@/lib/api";
import { offModelOf, offTitle } from "@/lib/models";

type Ask = { title: string; model: string; again: () => void };

/** Turns the model on for the caller; the off workflows are read again. */
export const turnModelOn = (model: string) =>
  ok(api.DELETE("/v1/studio/models/{model}/off", { params: { path: { model } } })).then(readOff);

/** An off workflow's model: its id and title. */
export type Off = { model: string; title: string };
// each off workflow's model by workflow id (GET /workflows?off=include and GET /models), read once per 30 s per tab
let offs: { at: number; by: Record<string, Off> } | null = null;
let reading: Promise<void> | null = null;
const subs = new Set<() => void>();
export function readOff() {
  reading ??= Promise.all([
    ok(api.GET("/v1/studio/workflows", { params: { query: { off: "include" } } })),
    ok(api.GET("/v1/studio/models")),
  ])
    .then(([w, l]) => {
      const by: Record<string, Off> = {};
      for (const x of w.workflows) {
        const m = x.off && offModelOf(l.models, x);
        if (m) by[x.id] = { model: m.id, title: m.title };
      }
      offs = { at: Date.now(), by };
    })
    .catch(() => undefined)
    .finally(() => {
      reading = null;
      subs.forEach((f) => f());
    });
  return reading;
}
/** The off workflows by id ({} until read). */
export function useOffWorkflows(): Record<string, Off> {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    subs.add(bump);
    if (!offs || Date.now() - offs.at > 30_000) void readOff();
    return () => void subs.delete(bump);
  }, []);
  return offs?.by ?? {};
}

export function useOffToast(onError: (msg: string) => void) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const models = () => ok(api.GET("/v1/studio/models")).then((l) => l.models);
  /** The workflow is on an off model: the toast; false when it is not (or the models can't be read). */
  const forWorkflow = async (w: S<"Workflow">, again: () => void) => {
    const m = offModelOf(await models().catch(() => []), w);
    if (m) setAsk({ title: m.title, model: m.id, again });
    return !!m;
  };
  /** A 409 `<Title> is off` (a stale list): the toast; false for any other error. */
  const forError = (err: unknown, again: () => void) => {
    const title = offTitle(message(err));
    if (!title) return false;
    void models()
      .then((ms) => {
        const m = ms.find((x) => x.title === title);
        if (m) setAsk({ title, model: m.id, again });
        else onError(message(err));
      })
      .catch(() => onError(message(err)));
    return true;
  };
  const turnOn = async () => {
    if (!ask) return;
    setAsk(null);
    try {
      await turnModelOn(ask.model);
      setDone(ask.title);
      ask.again();
    } catch (e) {
      onError(message(e));
    }
  };
  const node = ask ? (
    <Toast
      key={`off-${ask.model}`}
      tone="bad"
      onClose={() => setAsk(null)}
      actions={
        <button type="button" className="chip h-chip-sm" onClick={() => void turnOn()}>
          Turn on
        </button>
      }
    >
      {ask.title} is off
    </Toast>
  ) : done ? (
    <Toast key={`on-${done}`} tone="ok" onClose={() => setDone(null)}>
      Turned on · {done}
    </Toast>
  ) : null;
  return { node, forWorkflow, forError };
}
