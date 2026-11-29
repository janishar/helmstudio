// Revoice (plan 47, API 1.122; docs/mock/Revoice.dc.html; contracts/README.md "Revoice"): what the Gallery's dialog
// works out from the scan and the picks: the menu row's greyed reason, the RevoiceRequest, why Run is greyed, the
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
  if (workflows && !workflows.some((w) => REVOICE_WORKFLOWS.includes(w)))
    return "No Revoice model: Models";
  return "";
}

/** Speaker colours in order (RevoiceDialog): amber, sky, pink, violet, then again. */
const COLOURS = ["#f2b84b", "#7cc7f2", "#ff9ad0", "#d59bf6"];
export const colourOf = (i: number) => COLOURS[i % COLOURS.length];

/** A speaker's pick: keep as is (the default), a library voice (with a clip), or a take's part (in..out, ≤ 30 s). */
export type VoicePick =
  | { keep: true }
  | { voice_id: string; name: string }
  | { take_id: string; in: number; out: number; title: string };
export const KEEP: VoicePick = { keep: true };
/** The most of a take a voice is cloned from. */
export const MAX_PART_S = 30;

const changes = (p: VoicePick | undefined) => !!p && !("keep" in p);

/** The RevoiceRequest of the picks: every speaker with its target, the other sounds given to a speaker that changes
 * (one given to a speaker kept is nothing to convert), the background, the clone tick. */
export function revoiceRequest(
  scan: Pick<S<"SpeakerScan">, "speakers" | "others" | "separator">,
  picks: Record<string, VoicePick>,
  gives: Record<number, string>,
  backgroundDb: number,
  consent: boolean,
): S<"RevoiceRequest"> {
  const target = (p: VoicePick): S<"RevoiceTarget"> =>
    "voice_id" in p
      ? { voice_id: p.voice_id }
      : "take_id" in p
        ? { take_id: p.take_id, in: p.in, out: p.out }
        : { keep: true };
  return {
    speakers: scan.speakers.map((s) => ({ id: s.id, target: target(picks[s.id] ?? KEEP) })),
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
  if ("voice_id" in p) return [p.name, "library"];
  if ("take_id" in p) return [p.title, `take · ${p.in.toFixed(1)} to ${p.out.toFixed(1)} s`];
  return ["Keep as is", ""];
}
