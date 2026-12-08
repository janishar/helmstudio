"use client";
// Takes known by id in this tab (references show their thumbnails from here): fetched once each from
// GET /v1/studio/takes/{id}, or remembered from a pick or an upload.
import { useEffect, useReducer, useState } from "react";
import { api, ApiError, ok, type S } from "@/lib/api";

type Take = S<"Take">;

// ponytail: kept for the tab's life; signed thumb links expire, so a page open for hours may show broken thumbnails
const cache = new Map<string, Take | null>();
const pending = new Set<string>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** Takes already in hand (a pick, an upload) need no fetch. */
export function remember(takes: Take[]) {
  takes.forEach((t) => cache.set(t.id, t));
  notify();
}

/** Takes deleted here (a plugin line's Undo): shown as gone from now on. */
export function forget(ids: string[]) {
  ids.forEach((id) => cache.set(id, null));
  notify();
}

/** Looks up takes by id, fetching the ones not known yet: a take, undefined while loading, null when it is gone
 * (deleted, or not the caller's). */
export function useTakes(ids: string[]): (id: string) => Take | null | undefined {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    subs.add(bump);
    return () => void subs.delete(bump);
  }, []);
  const key = ids.join(",");
  useEffect(() => {
    for (const id of key ? key.split(",") : []) load(id);
  }, [key]);
  return (id) => cache.get(id);
}

function load(id: string) {
  if (cache.has(id) || pending.has(id)) return;
  pending.add(id);
  ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } }))
    .then((t) => cache.set(id, t))
    .catch((e) => e instanceof ApiError && e.status === 404 && cache.set(id, null))
    .finally(() => {
      pending.delete(id);
      notify();
    });
}

/** A take known here, outside a component (a menu being built); one not known yet is fetched for next time. */
export function peekTake(id: string): Take | null | undefined {
  load(id);
  return cache.get(id);
}

/** Star or unstar a take (PATCH starred; alpha.12 row 5): the answer remembered, so every screen here follows. */
export async function setStarred(id: string, on: boolean): Promise<Take> {
  const t = await ok(
    api.PATCH("/v1/studio/takes/{take_id}", {
      params: { path: { take_id: id } },
      body: { starred: on },
    }),
  );
  remember([t]);
  return t;
}

/** "Use in…" offers of a take (GET /v1/studio/takes/{id}/uses: the workflows it fits, inputs prefilled). */
export const usesOf = (id: string) =>
  ok(api.GET("/v1/studio/takes/{take_id}/uses", { params: { path: { take_id: id } } })).then(
    (r) => r.uses,
  );

/** "Use in…" offers of a take (GET /v1/studio/takes/{id}/uses: the workflows it fits, inputs prefilled); null
 * while loading or when they could not be read. */
export function useUses(takeId: string | undefined): S<"TakeOffer">[] | null {
  const [got, setGot] = useState<{ id: string; uses: S<"TakeOffer">[] } | null>(null);
  useEffect(() => {
    if (!takeId) return;
    let stop = false;
    usesOf(takeId)
      .then((uses) => !stop && setGot({ id: takeId, uses }))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [takeId]);
  return got && got.id === takeId ? got.uses : null;
}
