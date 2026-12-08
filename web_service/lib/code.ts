// Code shots in Create (plan 59 phase 3, API 1.137; docs/mock/CodeShots.dc.html frames 1-4; contracts/README.md
// "Code shots"): the form a code shot is made from, its POST /v1/studio/code/shots body, the cost line, the phase
// chips' words and the Fix guess.
import type { S } from "@/lib/api";
import { evaluate, readValue, toRaw, type Raw } from "@/lib/workflow";

type Style = S<"CodeStyle">;
type Param = S<"ParamSchema">;

/** The render node kinds of a code shot: the real one and the test stack's fake (studio's registry.IsCodeKind). */
const KINDS = ["code/render", "echo/code"];
/** A workflow that makes code shots: Create shows the Code form for it. */
export const isCode = (w?: Pick<S<"Workflow">, "nodes"> | null) =>
  !!w && Object.values(w.nodes ?? {}).some((n) => KINDS.includes(n.kind));

/** The six sizes (contracts: CodeShot width × height), as the Size popup lists them. */
export const SIZES: [number, number][] = [
  [1920, 1080],
  [1080, 1920],
  [1080, 1080],
  [1280, 720],
  [3840, 2160],
  [2160, 3840],
];
/** API 1.138 (plan 60): any even size, 320 to 3840 a side, at most 3840 × 2160 pixels (studio's dto.CodeSize). */
export const MIN_SIDE = 320;
export const MAX_SIDE = 3840;
const MAX_PIXELS = 3840 * 2160;
/** Why a code shot can't be w × h, in the size chip's words ("" when it can). */
export function sizeWhy(w: number, h: number): string {
  if (![w, h].every((n) => Number.isInteger(n) && n >= MIN_SIDE && n <= MAX_SIDE && n % 2 === 0))
    return `Even sides, ${MIN_SIDE} to ${MAX_SIDE}`;
  return w * h > MAX_PIXELS ? "Over 3840 × 2160 pixels" : "";
}
export const FPS = [24, 25, 30, 60] as const;
/** The Length popup's picks (s); any whole second from 2 s to 20 min may be typed. */
export const LENGTHS = [5, 10, 15, 20, 30, 60, 300, 600, 1200];
export const MIN_S = 2;
export const MAX_S = 1200;
/** A shot as long as a clip picked into a video input (alpha.11 row 20: Free's Under), in whole seconds, never past
 *  the clip's end. */
export const clipLength = (s: number) => Math.min(MAX_S, Math.max(MIN_S, Math.floor(s)));

/** A rows line: a credit's two fields (role, name); a plain line is ["", line]. */
export type Credit = [string, string];
export type CodeForm = {
  /** `<pack>/<name>` ("" until the styles are in: the first) */
  style: string;
  prompt: string;
  /** option name → what its control holds */
  options: Record<string, Raw>;
  /** a text's line, or a rows text's credits */
  texts: Record<string, string | Credit[]>;
  /** input name → take id */
  inputs: Record<string, string>;
  width: number;
  height: number;
  fps: number;
  length: number;
  /** null: the default (on for 3D and over 20 s) */
  stills: boolean | null;
  /** null: the Assistant's model */
  writer: S<"CodeWriter"> | null;
  /** "" is random */
  seed: string;
  /** plan 59 phase 6: the Sound chip */
  sound: Sound;
};

/** The Sound chip's values (contracts: CodeSound) and their words. */
export type Sound = S<"CodeSound">;
export const SOUNDS: [Sound, string][] = [
  ["off", "Off"],
  ["music", "Music"],
  ["music_effects", "Music + effects"],
];
/** The chip's text: what it makes. */
export const soundText = (v: Sound) =>
  v === "off" ? "No sound" : SOUNDS.find((x) => x[0] === v)![1];
/** Whether the style can make v (CodeStyle.sound: music, effects). */
export const soundFits = (v: Sound, s?: Pick<Style, "sound">) =>
  v === "off" || (v === "music" ? !!s?.sound?.includes("music") : !!s?.sound?.includes("effects"));
/** The sound a shot is sent with: the pick, or the most of it the style can make. */
export const soundOf = (v: Sound, s?: Pick<Style, "sound">): Sound =>
  soundFits(v, s) ? v : soundFits("music", s) ? "music" : "off";

export const NEW_FORM: CodeForm = {
  style: "",
  prompt: "",
  options: {},
  texts: {},
  inputs: {},
  width: 1920,
  height: 1080,
  fps: 24,
  length: 10,
  stills: null,
  writer: null,
  seed: "",
  sound: "off",
};

export const styleId = (s: Pick<Style, "pack" | "name">) => `${s.pack}/${s.name}`;
/** The chosen style among those on; one no longer on (its pack turned off) is none (alpha.11 row 18: "Style is off",
 * never another style in its place). */
export const styleOf = (styles: Style[] | null, f: CodeForm) =>
  f.style ? styles?.find((s) => styleId(s) === f.style) : undefined;

/** No pick yet: the form takes the list's first style, so it stays that style when its pack goes off. */
export const withStyle = (styles: Style[] | null, f: CodeForm): CodeForm =>
  !f.style && styles?.length ? { ...f, style: styleId(styles[0]) } : f;

/** The owner's point 5: Stills first is on for 3D styles and shots over 20 s unless the toggle says otherwise; a style
 * may set its own default for short shots (its manifest's `stills_first`, plan 59 phase 5), as studio does. */
export const stillsOn = (f: CodeForm, s?: Style) =>
  f.stills ?? ((s?.stills_first ?? s?.dim === "3d") || f.length > 20);

/** "12 s", "20 min", "1 min 30 s". */
export function lengthText(s: number) {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
}

/** A cost's time: "45 s", "3 min", "1 h 35 min". */
export function durText(s: number) {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** "90k", "600k", "1.2M", "800". */
export function tokensText(n: number) {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

/** The Generate key's line (contracts: RunPlanCode): the whole time, or once the render is over 10 min the render
 * alone (owner, 2026-12-06: "Keep render time"). */
export const costText = (c: S<"RunPlanCode">) =>
  c.render_s > 600
    ? `render ≈ ${durText(c.render_s)} · ${tokensText(c.tokens)} tokens`
    : `≈ ${durText(c.write_s + (c.sound_s ?? 0) + c.render_s)} · ${tokensText(c.tokens)} tokens`;

/** What an option's control holds now. */
export const optionRaw = (p: Param, f: CodeForm): Raw => f.options[p.name] ?? toRaw(p.default, p);

/** The style's option values as sent, and why any is not one (the option's label first, studio's words). */
export function optionValues(s: Style, f: CodeForm) {
  const values: Record<string, string | number | boolean> = {};
  const errors: Record<string, string> = {};
  for (const p of s.options) {
    const r = readValue(p, optionRaw(p, f));
    if ("error" in r) errors[p.name] = r.error;
    else values[p.name] = r.value as string | number | boolean;
  }
  return { values, errors };
}

/** The style's rules its option values break (contracts: Param rules, over the style's own options). */
export function optionRules(s: Style, f: CodeForm): { name: string; text: string }[] {
  const { values } = optionValues(s, f);
  const get = (ref: string) => {
    if (!(ref in values)) throw new Error(`no ${ref}`);
    return values[ref];
  };
  return s.options.flatMap((p) =>
    (p.rules ?? []).flatMap((r) => {
      try {
        const v = evaluate(r.when, get);
        if (!(Array.isArray(v) ? v.length : v)) return [];
        return [
          {
            name: p.name,
            text: r.error.replace(/\{([^{}]+)\}/g, (_, e: string) => String(evaluate(e, get))),
          },
        ];
      } catch {
        return [];
      }
    }),
  );
}

/** An option picked: its value, and the others its `sets` names for that value (contracts: Option sets). */
export function pickOption(s: Style, f: CodeForm, name: string, raw: Raw): CodeForm {
  const p = s.options.find((x) => x.name === name);
  const sets = p?.type === "enum" ? (p.sets?.[String(raw)] ?? {}) : {};
  const options = { ...f.options, [name]: raw };
  for (const [k, v] of Object.entries(sets)) {
    const q = s.options.find((x) => x.name === k);
    if (q) options[k] = toRaw(v, q);
  }
  return { ...f, options };
}

/** A credits line as sent: "Role: Name" (the style's guide), or the one field that is filled. */
export const creditLine = ([role, name]: Credit) =>
  role.trim() && name.trim() ? `${role.trim()}: ${name.trim()}` : role.trim() || name.trim();
/** A sent line back as its two fields. */
export function creditOf(line: string): Credit {
  const i = line.indexOf(": ");
  return i < 0 ? ["", line] : [line.slice(0, i), line.slice(i + 2)];
}

/** A stored text as the form keeps it: rows as their lines, a credits text's split "Role: Name", another's whole in
 * the name slot (API 1.151); a rows field stored as one string (older boards) is a line per line. */
export function formText(
  v: string | string[],
  t?: Pick<Style["texts"][number], "rows" | "credits">,
): string | Credit[] {
  const of = t?.credits ? creditOf : (l: string): Credit => ["", l];
  if (Array.isArray(v)) return v.map(of);
  return t?.rows ? v.split("\n").filter((l) => l.trim()).map(of) : v;
}

/** The texts as sent: a line trimmed (left out when empty), rows as their filled lines. */
export function textsOf(s: Style, f: CodeForm): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const t of s.texts) {
    const v = f.texts[t.name];
    if (t.rows) {
      const lines = (Array.isArray(v) ? v : []).map(creditLine).filter(Boolean);
      if (lines.length) out[t.name] = lines;
    } else if (typeof v === "string" && v.trim()) out[t.name] = v.trim();
  }
  return out;
}

/** Why Generate cannot send yet, in the key's words; null when it can. */
export function formWhy(s: Style | undefined, f: CodeForm): string | null {
  if (!s) return "No styles";
  const missing = s.inputs.find((i) => !i.optional && !f.inputs[i.name]);
  if (missing) return `Pick ${missing.label}`;
  const { errors } = optionValues(s, f);
  const bad = s.options.find((p) => errors[p.name]);
  if (bad) return `${bad.label ?? bad.name}: ${errors[bad.name]}`;
  const rule = optionRules(s, f)[0];
  if (rule) return rule.text;
  if (!f.prompt.trim()) return "Write a prompt";
  return null;
}

/** POST /v1/studio/code/shots's body (plan: the cost only). Stills first is always sent as the toggle shows it, so
 * what Create shows is what the shot does. */
export function shotBody(
  s: Style,
  f: CodeForm,
  session?: string | null,
  plan = false,
): S<"CodeShot"> {
  const inputs = Object.fromEntries(
    s.inputs.flatMap((i) => (f.inputs[i.name] ? [[i.name, f.inputs[i.name]]] : [])),
  );
  return {
    style: `${s.pack}/${s.name}@${s.version}`,
    // a plan's cost does not read the prompt: a fixed one keeps it from being asked again on every key
    prompt: plan ? "plan" : f.prompt.trim(),
    options: optionValues(s, f).values,
    texts: textsOf(s, f),
    ...(Object.keys(inputs).length && { inputs }),
    width: f.width as S<"CodeShot">["width"],
    height: f.height as S<"CodeShot">["height"],
    fps: f.fps as S<"CodeShot">["fps"],
    length_s: f.length,
    stills_first: stillsOn(f, s),
    ...(soundOf(f.sound, s) !== "off" && { sound: soundOf(f.sound, s) }),
    ...(f.writer && { writer: f.writer }),
    ...(f.seed !== "" && Number.isFinite(Number(f.seed)) && { seed: Number(f.seed) }),
    ...(session && { session_id: session }),
    ...(plan && { plan: true }),
  };
}

/** The Fix button's guess: half the tokens a round has cost so far (writing counts as the first round).
 * ponytail: a running average, not the style's numbers; a fix-only figure in RunPlan.code would be exact. */
export const fixGuess = (c: S<"RunCode">) =>
  Math.round((c.tokens_in + c.tokens_out) / (c.round + 1) / 2);

/** The phase chips' words for a code run (the run strip's pieces, contracts: Code shots phases): the waiting one
 * says so ("Preview · waiting", "Fixing 1/3 · waiting"); rendering counts chunks. */
export function codeStepText(
  run: Pick<S<"Run">, "code" | "progress">,
  title: string,
  phase: string,
) {
  const c = run.code;
  if (!c) return title;
  if (c.step === "wait") return `${title} · waiting`;
  // plan 59 phase 6: "Sound 1/2", the chained runs ended of all
  if (phase === "sound" && run.progress?.phase_id === "sound") return run.progress.phase ?? title;
  if (phase === "render" && run.progress?.chunk)
    return `${title} · chunk ${run.progress.chunk.k}/${run.progress.chunk.of}`;
  return title;
}

/** The chained sound runs of the session's code shots (Run.code.sound_runs, plan 59 phase 6): parts of their shot,
 * so Create neither follows their workflow nor puts them or their takes in the strip (the Gallery keeps the takes). */
export const chainedRuns = (runs: Pick<S<"Run">, "code">[] | null) =>
  new Set((runs ?? []).flatMap((r) => r.code?.sound_runs ?? []));

/** A still's time on its tile: "0:04", "0:00.5". */
export function stillTime(t: number) {
  const whole = Math.floor(t);
  const frac = t - whole;
  const base = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
  return frac >= 0.05 ? `${base}.${Math.round(frac * 10)}` : base;
}

// ------------------------------------------------------------------ Edit (plan 59 phase 4; frame 5)

/** The workflows that make code shots (studio's code-shot; the test stack's echo-code): a take of one has a code menu. */
export const CODE_WORKFLOWS = ["code-shot", "echo-code"];

/** A take from a code shot (Take.code, else its workflow: a Timeline take carries only that). */
export const isCodeTake = (t: {
  code?: unknown;
  workflow_id?: string | null;
  made_with?: { workflow_id?: string | null } | null;
}) => !!t.code || CODE_WORKFLOWS.includes(t.made_with?.workflow_id ?? t.workflow_id ?? "");

/** A bundle's manifest as the Edit dialog reads it (contracts/code/manifest.schema.json). */
export type CodeManifest = {
  width: number;
  height: number;
  fps: number;
  duration_s: number;
  dim: "2d" | "3d";
  style: { pack: string; name: string; version: string };
  options?: Record<string, string | number | boolean>;
  options_schema?: Param[];
  texts?: Record<string, string | string[]>;
};

/** The style an Edit shows: the one on (its labels and rows), its options as the take's manifest packed them; with the
 * style off, its text fields from the take's own texts (a list is rows). */
export function editStyle(m: CodeManifest, on?: Style): Style {
  const texts =
    on?.texts ??
    Object.entries(m.texts ?? {}).map(([name, v]) => ({
      name,
      label: name[0].toUpperCase() + name.slice(1).replace(/_/g, " "),
      max: Array.isArray(v) ? 200 : 2000,
      ...(Array.isArray(v) && { rows: 200 }),
    }));
  return {
    pack: m.style.pack,
    name: m.style.name,
    version: m.style.version,
    title: on?.title ?? m.style.name,
    dim: m.dim,
    for: on?.for ?? "",
    thumb_url: on?.thumb_url ?? "",
    options: m.options_schema ?? on?.options ?? [],
    inputs: [],
    texts,
  };
}

/** The Edit form as the take was made (its manifest). */
export function editForm(m: CodeManifest, s: Style): CodeForm {
  const options: Record<string, Raw> = {};
  for (const p of s.options)
    if (m.options && p.name in m.options) options[p.name] = toRaw(m.options[p.name], p);
  const texts: CodeForm["texts"] = {};
  for (const [k, v] of Object.entries(m.texts ?? {}))
    texts[k] = formText(v, s.texts.find((t) => t.name === k));
  return {
    ...NEW_FORM,
    style: `${m.style.pack}/${m.style.name}`,
    options,
    texts,
    width: m.width,
    height: m.height,
    fps: m.fps,
    length: Math.round(m.duration_s),
  };
}

/** POST …/takes/{id}/code-edit's body: every text as shown (an emptied one clears), the options, size, fps and
 * length; the change only when there is one (none: a re-render, 0 tokens); the sound only when changed (absent: the
 * take's). */
export function editBody(
  s: Style,
  f: CodeForm,
  change: string,
  plan = false,
  sound?: Sound,
): S<"CodeEdit"> {
  const texts: Record<string, string | string[]> = {};
  for (const t of s.texts) {
    const v = f.texts[t.name];
    texts[t.name] = t.rows
      ? (Array.isArray(v) ? v : []).map(creditLine).filter(Boolean)
      : typeof v === "string"
        ? v.trim()
        : "";
  }
  return {
    ...(change.trim() && { change: change.trim() }),
    options: optionValues(s, f).values,
    texts,
    width: f.width as S<"CodeEdit">["width"],
    height: f.height as S<"CodeEdit">["height"],
    fps: f.fps as S<"CodeEdit">["fps"],
    length_s: f.length,
    ...(sound && { sound }),
    ...(plan && { plan: true }),
  };
}
