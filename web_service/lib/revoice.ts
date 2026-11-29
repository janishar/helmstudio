// Revoice (plan 47, API 1.122; 1.123 Magic and the Timeline; docs/mock/Revoice.dc.html; contracts/README.md "Revoice"):
// what the dialog works out from the scan and the picks: the menu rows' greyed reasons (a Gallery take, a Magic shot, a
// Timeline clip), the guessed voices, spans drawn and moved by hand, the RevoiceRequest, why Run is greyed, the
// estimate, the running steps from the run's phases and the result's sync line from its report.
import type { S } from "@/lib/api";

type Take = S<"Take">;
type Run = S<"Run">;

/** The workflows a revoice run is made with (the real pack's and the echo fakes). */
export const REVOICE_WORKFLOWS = ["revoice", "revoice-audio", "echo-revoice", "echo-revoice-audio"];

/** The Revoiced mark: a take made by a revoice workflow. */
export const isRevoiced = (t: Pick<Take, "made_with">) =>
  REVOICE_WORKFLOWS.includes(t.made_with?.workflow_id ?? "");

/** The menu row: absent (null) on an image, a music or a sound take; else its greyed reason, or "" when it opens the dialog. `workflows`:
 * the revoice workflow ids GET /workflows/{id} found (they are never listed; null while unknown: not greyed, the scan's 409 says why). */
export function revoiceOff(t: Take, workflows: string[] | null): string | null {
  if (t.kind !== "video" && t.kind !== "audio") return null;
  // music and sound takes keep their short menu (no speech to revoice)
  if (t.kind === "audio" && t.sound && t.sound !== "voice") return null;
  if (t.kind === "video" && !t.video?.has_audio) return "No sound in this take";
  return noModel(workflows);
}

const noModel = (workflows: string[] | null) =>
  workflows && !workflows.some((w) => REVOICE_WORKFLOWS.includes(w))
    ? "No Revoice model: Models"
    : "";

/** API 1.123: a Magic shot's Sound › Revoice…: "" when it opens the dialog, else why it is greyed. */
export function shotRevoiceOff(
  o: { sound: boolean; off: boolean; detached: boolean },
  workflows: string[] | null,
): string {
  if (o.off) return "Turned off";
  if (o.detached) return "Put sound back first";
  if (!o.sound) return "No sound in this take";
  return noModel(workflows);
}

/** API 1.123: a Timeline V1 clip's Revoice…: "" when it opens the dialog, else why it is greyed. */
export function clipRevoiceOff(
  o: { sound: boolean; detached: boolean },
  workflows: string[] | null,
): string {
  if (o.detached) return "Put sound back first";
  if (!o.sound) return "No sound in this take";
  return noModel(workflows);
}

/** Speaker colours in order (RevoiceDialog): amber, sky, pink, violet, then again. */
const COLOURS = ["#f2b84b", "#7cc7f2", "#ff9ad0", "#d59bf6"];
export const colourOf = (i: number) => COLOURS[i % COLOURS.length];

/** A speaker's pick: keep as is (the default), a library voice (with a clip), or a take's part (in..out, ≤ 30 s). */
export type VoicePick =
  | { keep: true }
  /** `character`: a board character's voice (its kind word); `bad`: why it can't be used (no clip) */
  | { voice_id: string; name: string; character?: boolean; bad?: string }
  | { take_id: string; in: number; out: number; title: string };
export const KEEP: VoicePick = { keep: true };
/** The most of a take a voice is cloned from. */
export const MAX_PART_S = 30;

const changes = (p: VoicePick | undefined) => !!p && !("keep" in p);

/** The words of a voice with no clip (the 1.120 rule). */
export const noClip = (name: string) =>
  `${name}'s voice has no clip: pick one of ${name}'s lines, or save a take as ${name}'s voice`;

type VoiceItem = { id: string; name: string; voice?: { clip?: unknown } | null };

/** API 1.123: the picks a Magic scan's guesses give: each guessed speaker on its asset's voice (a character's),
 * `bad` when that voice has no clip; a speaker with no guess or no voice keeps (Keep as is). */
export function guessPicks(
  scan: Pick<S<"SpeakerScan">, "speakers">,
  voices: VoiceItem[],
): Record<string, VoicePick> {
  const out: Record<string, VoicePick> = {};
  for (const s of scan.speakers) {
    const id = s.guess?.voice_id;
    if (!id) continue;
    const v = voices.find((x) => x.id === id);
    const name = v?.name ?? `${s.guess!.name}'s voice`;
    // ponytail: a voice missing from the library list is sent as it is; studio says why if it is gone
    out[s.id] = {
      voice_id: id,
      name,
      character: true,
      ...(v && !v.voice?.clip ? { bad: noClip(v.name) } : {}),
    };
  }
  return out;
}

/** The shortest span drawn, or left by moving an edge. */
export const MIN_SPAN_S = 0.1;
type Span = S<"TimeSpan">;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** A span drawn over a..b on a strip of `d` seconds: held to the take, joined with the spans it touches. */
export function drawSpan(spans: Span[], a: number, b: number, d: number): Span[] {
  let start = r2(Math.max(0, Math.min(a, b)));
  let end = r2(Math.min(d, Math.max(a, b)));
  if (end - start < MIN_SPAN_S) return spans;
  const keep: Span[] = [];
  for (const sp of spans)
    if (sp.end < start || sp.start > end) keep.push(sp);
    else {
      start = Math.min(start, sp.start);
      end = Math.max(end, sp.end);
    }
  return [...keep, { start, end }].sort((x, y) => x.start - y.start);
}

/** Span `i`'s edge moved to `x`: held between its neighbours and the take, at least MIN_SPAN_S long. */
export function moveEdge(
  spans: Span[],
  i: number,
  edge: "start" | "end",
  x: number,
  d: number,
): Span[] {
  const sp = spans[i];
  if (!sp) return spans;
  const lo = edge === "start" ? (spans[i - 1]?.end ?? 0) : sp.start + MIN_SPAN_S;
  const hi = edge === "start" ? sp.end - MIN_SPAN_S : (spans[i + 1]?.start ?? d);
  const v = r2(Math.max(lo, Math.min(hi, x)));
  return spans.map((s, j) => (j === i ? { ...s, [edge]: v } : s));
}

/** A row's seconds: its spans' sum. */
export const spanSeconds = (spans: Span[]) => r2(spans.reduce((a, s) => a + s.end - s.start, 0));

/** The RevoiceRequest of the picks: every speaker with its target, the other sounds given to a speaker that changes
 * (one given to a speaker kept is nothing to convert), the background, the clone tick. */
export function revoiceRequest(
  scan: Pick<S<"SpeakerScan">, "speakers" | "others" | "separator">,
  picks: Record<string, VoicePick>,
  gives: Record<number, string>,
  backgroundDb: number,
  consent: boolean,
  /** API 1.123: a speaker's spans drawn or moved by hand, sent as its `spans` */
  spans: Record<string, S<"TimeSpan">[]> = {},
): S<"RevoiceRequest"> {
  const target = (p: VoicePick): S<"RevoiceTarget"> =>
    "voice_id" in p
      ? { voice_id: p.voice_id }
      : "take_id" in p
        ? { take_id: p.take_id, in: p.in, out: p.out }
        : { keep: true };
  return {
    speakers: scan.speakers.map((s) => ({
      id: s.id,
      target: target(picks[s.id] ?? KEEP),
      ...(spans[s.id] ? { spans: spans[s.id] } : {}),
    })),
    others: scan.others.flatMap((o, i) =>
      changes(picks[gives[i]]) ? [{ start: o.start, end: o.end, to: gives[i] }] : [],
    ),
    background_db: backgroundDb,
    separator: scan.separator,
    consent,
  };
}

/** Why Run is greyed ("" when it can go): the speakers not found yet, nothing to change, the clone tick. */
export function runOff(
  scan: S<"SpeakerScan"> | null,
  picks: Record<string, VoicePick>,
  backgroundDb: number,
  consent: boolean,
): string {
  if (scan?.state !== "ready") return "Waiting for the speakers";
  const bad = scan.speakers.find((s) => {
    const p = picks[s.id];
    return !!p && "voice_id" in p && !!p.bad;
  });
  if (bad) return `${bad.label || bad.id} needs a voice with a clip`;
  const ps = scan.speakers.map((s) => picks[s.id]);
  if (!ps.some(changes) && backgroundDb === 0) return "Nothing to change";
  if (!consent && ps.some((p) => !!p && "take_id" in p)) return "Tick the voice right first";
  return "";
}

/** Whether a pick is a take (the clone tick shows). */
export const needsConsent = (picks: Record<string, VoicePick>) =>
  Object.values(picks).some((p) => "take_id" in p);

/** Run's estimate: 10 + 2.5 × the take's seconds (the revoice tool's own rule). */
export const estimate = (seconds: number) => `about ${Math.round(10 + 2.5 * seconds)} s`;

/** The take's length. */
export const lengthOf = (t: Take) => t.video?.duration_s ?? t.audio?.duration_s ?? 0;

/** "−62 dB · almost none": the background level the scan measured. */
export function levelText(db: number | undefined): string {
  if (db === undefined) return "";
  // ponytail: three plain words by level; the board names only "almost none"
  const word = db <= -50 ? "almost none" : db <= -30 ? "quiet" : "clear";
  return `${Math.round(db)} dB · ${word}`.replace("-", "−");
}

/** A dB value as the slider says it: "0 dB", "+3 dB", "−6 dB". */
export const dbText = (db: number) => (db > 0 ? `+${db} dB` : `${db} dB`.replace("-", "−"));

/** "0.4 s" (one decimal). */
export const secs = (s: number) => `${s.toFixed(1)} s`;

/** The span's place on a strip of `d` seconds: left and width in percent. */
export const spanStyle = (sp: S<"TimeSpan">, d: number) => ({
  left: `${(100 * sp.start) / (d || 1)}%`,
  width: `${(100 * (sp.end - sp.start)) / (d || 1)}%`,
});

/** The revoice node's phases in order (registry `revoice/revoice`). */
const PHASES = ["separate", "convert", "mix"] as const;
export type StepState = "done" | "run" | "wait";

/** Each phase's state from the run: all done once it succeeded; else those before the phase it is in are done. */
export function phaseStates(
  r: Pick<Run, "status" | "progress">,
): Record<(typeof PHASES)[number], StepState> {
  const at =
    r.status === "succeeded"
      ? PHASES.length
      : Math.max(
          0,
          PHASES.indexOf((r.progress?.phase_id ?? "separate") as (typeof PHASES)[number]),
        );
  const active = r.status === "running" || r.status === "queued";
  const of = (i: number): StepState => (i < at ? "done" : i === at && active ? "run" : "wait");
  return { separate: of(0), convert: of(1), mix: of(2) };
}

/** The run's report (`resolved.texts["revoice.report"]`), null when it has none or it is not JSON. */
export function reportOf(r: Pick<Run, "resolved">): S<"RevoiceReport"> | null {
  const raw = r.resolved?.texts?.["revoice.report"];
  if (!raw) return null;
  try {
    return JSON.parse(raw) as S<"RevoiceReport">;
  } catch {
    return null;
  }
}

/** The sync line: "Timing exact · voice match 0.71" (the mean of the speakers' matches, two decimals). */
export function syncLine(rep: S<"RevoiceReport"> | null): string {
  if (!rep) return "Timing exact";
  const m = rep.speakers.map((s) => s.match);
  return m.length
    ? `Timing exact · voice match ${(m.reduce((a, b) => a + b, 0) / m.length).toFixed(2)}`
    : "Timing exact";
}

/** What a pick reads on its button: the label and the small kind word. */
export function pickText(p: VoicePick): [string, string] {
  if ("voice_id" in p) return [p.name, p.character ? "character" : "library"];
  if ("take_id" in p) return [p.title, `take · ${p.in.toFixed(1)} to ${p.out.toFixed(1)} s`];
  return ["Keep as is", ""];
}
