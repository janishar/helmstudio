"use client";
// Take actions on a V1 clip (contracts/README.md "Timeline: Take actions", docs/mock/TakeActions.dc.html): the
// offers of GET …/clips/{clip}/actions for the timeline's range (only those offered), each a form under "Generate
// from this clip" (the prompt, what the range or extension comes to, the same node's switches, Replace or Insert
// after / before), run by POST …/shots: the slot holds the shot's placeholder until the take fills it.
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ErrorNote } from "@/components/kit";
import { PromptArea } from "@/components/create/prompt";
import { Switch } from "@/components/create/form";
import { extensionOf, useFrameGrid } from "@/components/create/source";
import { api, message, ok, type S } from "@/lib/api";
import {
  actionSlot,
  audioMap,
  estimateLength,
  extendMap,
  floorGrid,
  insertsBefore,
  progressive,
  retakeMap,
  type Placement,
} from "@/lib/source";
import { newId, shortTime, timecode, type Clip, type Norm } from "@/lib/timeline";
import { useHosts } from "@/components/create/memory-chip";
import { DOWN_KEY, useHealth } from "@/lib/health";
import { runnerWhy } from "@/lib/run-on";
import type { FormSlot, Started, Want } from "@/lib/timeline";
import {
  blockNotes,
  buildInputs,
  display,
  fields as fieldsOf,
  isRef,
  isSpan,
  optionBlocked,
  pretty,
  prettyModel,
  rawsFrom,
  readValue,
  toRaw,
  type Field,
  type Raw,
} from "@/lib/workflow";
import { Range } from "@/components/range";

type Timeline = S<"Timeline">;
type Offer = S<"TakeOffer">;

/** The action whose shot a slot holds (clip id → its action and the source clip's shot number), for the
 * placeholder's title; this tab's only. */
const shots = new Map<string, { action: string; replace: boolean; source?: number }>();

/** The placeholder of an action's shot: "Retaking Shot 3", "Extending Shot 3" (an inserted clip names its source),
 * "Retake failed"; null for another shot. */
export function actionShot(c: Clip, name?: string): { title: string; failed: boolean } | null {
  const a = c.shot && shots.get(c.id);
  if (!a || !c.shot) return null;
  if (c.shot.status === "failed")
    return { title: `${a.action.split(" ")[0]} failed`, failed: true };
  return {
    title: [progressive(a.action), a.replace ? name : a.source && `Shot ${a.source}`]
      .filter(Boolean)
      .join(" "),
    failed: false,
  };
}

/** The clip's actions for the range (sequence seconds; null: the whole clip), each opening its form. */
export function ClipActions({
  tl,
  doc,
  clip,
  range,
  workflows,
  disabled,
  onDone,
  openFirst,
  openId,
  ask,
  onForm,
}: {
  tl: Timeline;
  doc: Norm;
  clip: Clip;
  range: [number, number] | null;
  workflows: S<"Workflow">[];
  disabled: boolean;
  onDone: (t: Timeline) => void;
  /** opens the first action's form once they are read (an audio clip's menu: Make shot) */
  openFirst?: boolean;
  /** opens this offer's form once read (`<workflow> <param>`: a clip's right-click menu) */
  openId?: string;
  /** the take action the assistant asked for (extend, retake, insert, replace), prefilled */
  ask?: Want;
  /** its form once open, for the assistant's card; "none" when the clip offers no such action */
  onForm?: (f: FormSlot) => void;
}) {
  const [got, setGot] = useState<{ key: string; actions: Offer[] } | null>(null);
  // null: none chosen yet ("" closed)
  const [chosen, setOpen] = useState<string | null>(null);
  const key = JSON.stringify([tl.id, tl.revision, clip.id, range]);
  useEffect(() => {
    let stop = false;
    const [timeline, cid, r] = [tl.id, clip.id, range];
    ok(
      api.GET("/v1/studio/timelines/{timeline_id}/clips/{clip_id}/actions", {
        params: {
          path: { timeline_id: timeline, clip_id: cid },
          query: r ? { start: r[0], end: r[1] } : {},
        },
      }),
    )
      .then((a) => !stop && setGot({ key, actions: a.actions }))
      .catch(() => !stop && setGot({ key, actions: [] }));
    return () => {
      stop = true;
    };
    // the key holds every input of the request
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // an extend first when it applies (docs/mock/TakeActions: Extend, Retake a section, Audio to video)
  const extend = (o: Offer) => Object.keys(o.inputs).some((k) => k.endsWith(".direction"));
  const actions = got?.key === key ? [...got.actions].sort((a, b) => +extend(b) - +extend(a)) : [];
  const idOf = (o: Offer) => `${o.workflow_id} ${o.param}`;
  // the assistant's: an extend, a retake (a section), or the first that places its result (insert, replace)
  const words = (o: Offer) => (o.action ?? o.title).toLowerCase();
  const asked = ask?.kind
    ? actions.find(
        (o) =>
          !o.slot &&
          (ask.kind === "extend"
            ? extend(o)
            : ask.kind === "retake"
              ? words(o).startsWith("retake")
              : true),
      )
    : undefined;
  const loaded = got?.key === key;
  useEffect(() => {
    if (ask?.kind && loaded && !asked) onForm?.("none");
  }, [ask, loaded, asked, onForm]);
  const open =
    chosen ??
    (asked
      ? idOf(asked)
      : openId && actions.some((o) => idOf(o) === openId)
        ? openId
        : openFirst && actions[0]
          ? idOf(actions[0])
          : null);
  // an audio clip's offers are Make shot (API 1.32): one per family, named by it when there are several
  const makes = actions.filter((o) => o.slot).length;
  return actions.map((o) => {
    const id = idOf(o);
    const w = workflows.find((x) => x.id === o.workflow_id);
    return (
      <div key={id} className="flex flex-col gap-2">
        <button
          type="button"
          className="act"
          aria-expanded={open === id}
          disabled={disabled}
          onClick={() => setOpen(open === id ? "" : id)}
        >
          {o.slot ? (makes > 1 ? `Make shot · ${o.title}` : "Make shot") : (o.action ?? o.title)}
        </button>
        {open === id &&
          (w ? (
            <ActionForm
              key={key}
              tl={tl}
              doc={doc}
              clip={clip}
              offer={o}
              workflow={w}
              onDone={(t) => {
                setOpen("");
                onDone(t);
              }}
              {...(o === asked && { ask, onForm })}
            />
          ) : (
            <ErrorNote>The workflow {o.workflow_id} is not available any more.</ErrorNote>
          ))}
      </div>
    );
  });
}

/** One action's form: the prompt, the range's or extension's readout, the same node's switches, where the result
 * goes and Generate. */
function ActionForm({
  tl,
  doc,
  clip,
  offer,
  workflow,
  onDone,
  ask,
  onForm,
}: {
  tl: Timeline;
  doc: Norm;
  clip: Clip;
  offer: Offer;
  workflow: S<"Workflow">;
  onDone: (t: Timeline) => void;
  ask?: Want;
  onForm?: (f: FormSlot) => void;
}) {
  const fields = useMemo(() => fieldsOf(workflow), [workflow]);
  // docs/mock/ErrorStates.dc.html b3: no runner for the workflow's env greys Generate, with the line under it; the
  // studio down greys it too (the banner says why)
  const hosts = useHosts();
  const down = useHealth().down;
  const why = down ? null : runnerWhy(hosts, workflow.env);
  const [raws, setRaws] = useState<Record<string, Raw>>(() => {
    const r = rawsFrom(fields, offer.inputs);
    // the assistant's prompt and seconds, as typed into the form
    const p = fields.find((f) => f.param.type === "text");
    const x = extensionOf(fields);
    if (p && ask?.prompt) r[p.key] = ask.prompt;
    if (x && ask?.seconds != null) r[x.seconds.key] = String(ask.seconds);
    return r;
  });
  const before = insertsBefore(offer);
  const extendsAfter = Object.entries(offer.inputs).some(
    ([k, v]) => k.endsWith(".direction") && v === "after",
  );
  const [place, setPlace] = useState<Placement>(
    ask?.kind === "insert"
      ? "insert"
      : ask?.kind === "replace"
        ? "replace"
        : extendsAfter
          ? "insert"
          : "replace",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const grid = useFrameGrid(offer.family);
  const take = clip.take_id ? tl.takes[clip.take_id] : undefined;
  const v = take?.video;
  const raw = (f: Field) => raws[f.key] ?? toRaw(f.initial, f.param);
  const value = (f: Field) => {
    const r = readValue(f.param, raw(f));
    return "value" in r ? r.value : null;
  };
  const prompt = fields.find((f) => f.param.type === "text");
  const span = fields.find((f) => f.param.type === "span");
  const trim = fields.find((f) => f.param.type === "media" && f.param.trim);
  const ext = extensionOf(fields);
  const model = fields.filter((f) => f.model && f.param.type === "enum");
  // the model row (docs/mock/LtxFeatures frame 8): a variant with a choice; an option another input's values_by
  // refuses (Extend before on Distilled) is faded with its reason (API 1.39)
  const variant = model.find((f) => f.param.name === "variant" && (f.param.enum?.length ?? 0) > 1);
  const blocked = Object.fromEntries(
    (variant?.param.enum ?? []).map((o) => [o, variant && optionBlocked(variant, o, fields, raws)]),
  );
  const name = take?.title ?? "this clip";

  // what the run makes of the range, the extension or the part (lib/source: check.py's maps)
  const sp = span && raw(span);
  const stretch =
    sp && isSpan(sp) && v && grid ? retakeMap(sp.start, sp.end, v.fps, v.frames, grid) : null;
  const seconds = ext ? Number(raw(ext.seconds)) : 0;
  const grown =
    ext && v && grid
      ? extendMap(seconds, before ? "before" : "after", v.fps, v.frames, grid)
      : null;
  const part = trim && raw(trim);
  const audioFps = trim ? Number(trim.siblings?.fps) : 0;
  const clipOfPart =
    part && isRef(part) && part.out != null && grid && audioFps > 0
      ? audioMap(part.in ?? 0, part.out, audioFps, grid)
      : null;
  const all = Object.fromEntries(
    fields.map((f) => [f.key, value(f)]).filter(([, x]) => x !== null),
  );
  const length = estimateLength(all, v?.fps ?? 24, grid, trim?.param.max_s);
  const s1 = (x: number) => `${x.toFixed(1)} s`;
  // plan 62 TD6 (d): where the result goes in a few words ("New 3.0 s · after S2"), the chosen one only
  const short = clip.number ? `S${clip.number}` : name;
  const note =
    place === "insert"
      ? `New ${s1(length)} · ${before ? "before" : "after"} ${short}`
      : ext
        ? before
          ? `${short} starts at the new part`
          : `${short} runs to ${grown && "frames" in grown && v ? `${(grown.frames / v.fps).toFixed(2)} s` : "the extension's end"} · later clips move`
        : span
          ? "Keeps in and out"
          : `Takes ${short}'s slot`;

  async function generate(): Promise<Started> {
    if (down || why) return { error: why?.key ?? DOWN_KEY };
    setBusy(true);
    setError("");
    try {
      const built = buildInputs(fields, raws);
      const bad = Object.entries(built.errors)[0];
      if (bad) throw new Error(`${bad[0]}: ${bad[1]}`);
      const id = newId(doc);
      // Make shot (API 1.32): the offer's own slot, placed exactly at the audio clip's start on V1
      const slot = offer.slot
        ? { ...offer.slot, id }
        : actionSlot(offer, { id: clip.id, at: clip.at ?? 0 }, place, length, id);
      const res = await ok(
        api.POST("/v1/studio/timelines/{timeline_id}/shots", {
          params: { path: { timeline_id: tl.id } },
          body: {
            slot,
            run: {
              workflow_id: workflow.id,
              inputs: built.inputs,
              ...(tl.defaults.looks.length && { looks: tl.defaults.looks }),
            },
          },
        }),
      );
      shots.set("clip" in slot ? slot.clip : id, {
        action: offer.action ?? offer.title,
        replace: place === "replace",
        source: clip.number,
      });
      onDone(res.timeline);
      return { timeline: res.timeline, clip: "clip" in slot ? slot.clip : id };
    } catch (e) {
      setError(message(e));
      return { error: message(e) };
    } finally {
      setBusy(false);
    }
  }

  // the form as the assistant's card reads it; its Generate is this one
  useEffect(() => {
    if (!onForm) return;
    const built = buildInputs(fields, raws);
    onForm({
      model: [model[0]?.nodeTitle, ...prettyModel(model.map((f) => String(raw(f))))]
        .filter(Boolean)
        .join(" · "),
      detail: `${offer.action ?? offer.title} · ${name} at ${shortTime(clip.at ?? 0)} · ${s1(length)} · ${place === "insert" ? (before ? "insert before" : "insert after") : "replace"}`,
      prompt: prompt ? String(raw(prompt)) : "",
      run: { workflow_id: workflow.id, inputs: built.inputs },
      generate,
    });
    return () => onForm(null);
  });

  return (
    <div className="flex flex-col gap-2.5 rounded-[18px_18px_18px_8px] bg-s2 p-3">
      {variant && (
        <>
          <div className="flex items-center justify-between gap-2">
            <span>{display(variant, "").label}</span>
            <div className="seg" role="group" aria-label={display(variant, "").label}>
              {variant.param.enum?.map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={raw(variant) === o}
                  aria-disabled={blocked[o] ? true : undefined}
                  title={blocked[o] ?? undefined}
                  className={blocked[o] ? "opacity-55" : undefined}
                  onClick={() => !blocked[o] && setRaws((r) => ({ ...r, [variant.key]: o }))}
                >
                  {pretty(o)}
                </button>
              ))}
            </div>
          </div>
          {blockNotes(variant, fields, raws).map((why) => (
            <span key={why} className="text-[12px] text-t2">
              {why}
            </span>
          ))}
        </>
      )}
      {prompt && (
        <>
          <label htmlFor={`act-${prompt.key}`} className="text-[12px] text-t2">
            {prompt.param.label ?? "Prompt"}
          </label>
          <PromptArea
            id={`act-${prompt.key}`}
            expand={prompt.param.label ?? "Prompt"}
            rows={2}
            value={String(raw(prompt))}
            onChange={(x) => setRaws((r) => ({ ...r, [prompt.key]: x }))}
            placeholder="What happens in this stretch"
            className="w-full resize-none rounded-field border-0 bg-s4 px-2.5 py-2 text-[13px] text-t1 outline-0"
          />
        </>
      )}
      {stretch && grid && (
        // TD6 (d): the stretch on the take's time and its length; its frames on the grid on hover
        <span
          className={`mono text-[12px] ${"error" in stretch ? "text-bad" : "text-t2"}`}
          title={
            "error" in stretch
              ? undefined
              : `Regenerates frames ${Math.round(stretch.map.new_in_s * v!.fps)} – ${Math.round(stretch.map.new_out_s * v!.fps) - 1} on the ${grid.step}-frame grid`
          }
        >
          {"error" in stretch
            ? stretch.error
            : `${timecode(stretch.map.new_in_s)}–${timecode(stretch.map.new_out_s)} · ${s1(stretch.map.new_out_s - stretch.map.new_in_s)}`}
        </span>
      )}
      {ext && (
        <>
          <label
            htmlFor={`act-${ext.seconds.key}`}
            className="flex items-center justify-between gap-2"
          >
            <span>{ext.seconds.param.label ?? "Seconds"}</span>
            <span className="mono text-[12px]">
              {s1(seconds)}
              {grown && "frames" in grown && v && grid
                ? ` · + ${grown.frames - floorGrid(v.frames, grid)} frames`
                : ""}
              {` · ${before ? "before" : "after"}`}
            </span>
          </label>
          <Range
            id={`act-${ext.seconds.key}`}

            min={ext.seconds.param.min}
            max={ext.seconds.param.max}
            step={ext.seconds.param.step ?? 0.1}
            value={seconds}
            onChange={(e) => setRaws((r) => ({ ...r, [ext.seconds.key]: e.target.value }))}
            className="w-full accent-a2"
          />
          {grown && "error" in grown && (
            <span className="mono text-[12px] text-bad">{grown.error}</span>
          )}
        </>
      )}
      {clipOfPart && part && isRef(part) && (
        <span className="mono text-[12px] text-t2">
          {"error" in clipOfPart
            ? clipOfPart.error
            : `${(part.in ?? 0).toFixed(2)} – ${part.out!.toFixed(2)} s → ${clipOfPart.frames} frames · ${clipOfPart.map.new_out_s.toFixed(2)} s`}
        </span>
      )}
      {span &&
        fields
          .filter((f) => f.node === span.node && f.param.type === "bool")
          .map((f) => (
            <Switch
              key={f.key}
              f={f}
              raw={raw(f)}
              onChange={(k, x) => setRaws((r) => ({ ...r, [k]: x as Raw }))}
            />
          ))}
      {offer.slot && "at" in offer.slot && (
        <>
          <span className="mono order-first text-[12px]">
            {[
              offer.action ?? offer.title,
              model[0]?.nodeTitle,
              `at ${timecode(offer.slot.at)}`,
              `${(offer.slot.length ?? 0).toFixed(2)} s, into V1`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="text-[12px] text-t2">
            The clip&apos;s sound goes in as the shot&apos;s audio
            {trim?.param.max_s ? `, up to ${trim.param.max_s.toFixed(1)} s` : ""}. The picture
            follows the sound; it is not lip sync.
          </span>
        </>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${offer.slot ? "hidden" : ""}`}>
        <div className="seg" role="group" aria-label="Where the result goes">
          <button
            type="button"
            aria-pressed={place === "replace"}
            onClick={() => setPlace("replace")}
          >
            Replace
          </button>
          <button
            type="button"
            aria-pressed={place === "insert"}
            onClick={() => setPlace("insert")}
          >
            {before ? "Insert before" : "Insert after"}
          </button>
        </div>
        <span className="mono text-[12px] text-t2">{note}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {model.length > 0 && (
          <span className="chip h-chip-sm" title={model[0].nodeHelp}>
            {[model[0].nodeTitle, ...prettyModel(model.map((f) => String(raw(f))))].join(" · ")}
          </span>
        )}
        {/* TD6 (d): the result's length */}
        <span className="chip h-chip-sm mono">{s1(length)}</span>
        {tl.session_id && (
          <Link
            href={`/?s=${encodeURIComponent(tl.session_id)}`}
            className="chip bevel rounded-field"
          >
            Open in Create
          </Link>
        )}
        <div className="grow" />
        <button
          type="button"
          className="key h-key px-5 text-sm"
          disabled={busy || !!why || down}
          onClick={() => void generate()}
        >
          {busy ? (
            "Starting…"
          ) : why || down ? (
            <span className="flex flex-col items-center gap-px">
              Generate
              <span className="mono text-[11px] font-medium">{why?.key ?? DOWN_KEY}</span>
            </span>
          ) : (
            "Generate"
          )}
        </button>
      </div>
      {why && (
        <p className="why" role="status">
          <TriangleAlert size={14} aria-hidden />
          {why.line}
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

/** The inspector's note when a range narrows the offers (docs/mock/TakeActions.dc.html). */
export const ActionsNote = () => (
  <span className="text-[12px] text-t2">
    Extend shows when the range reaches the take&apos;s end (after) or starts at its first frame
    (before).
  </span>
);
