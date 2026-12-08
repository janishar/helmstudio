// Code shots in Magic (plan 60 phase 2, API 1.138; docs/mock/MagicCodeShots.dc.html; contracts/README.md "Magic: code
// shots"): which block is a Code shot, its request.code as the shared style form edits it, the brief the writer reads
// (studio builds it; this is its outline for the dialog), the step badge of its held run and the plan's code line.
import type { S } from "@/lib/api";
import {
  CODE_WORKFLOWS,
  formText,
  durText,
  textsOf,
  tokensText,
  NEW_FORM,
  type CodeForm,
} from "@/lib/code";
import { readValue, toRaw, type Raw } from "@/lib/workflow";
import {
  lookFor,
  lookParts,
  sceneAt,
  end,
  type Asset,
  type Block,
  type Doc,
  type MagicCode,
  type MagicRequest,
  type Ref,
} from "@/lib/magic";
import { kindOf, type BlockRun, type Kinds, type Plan } from "@/lib/magic-standard";

type Style = S<"CodeStyle">;
type RunCode = S<"RunCode">;

/** A Code shot: a video block on a code workflow (studio's magic.IsCode). */
export const isCodeBlock = (b: Pick<Block, "kind" | "request">) =>
  b.kind === "video" && CODE_WORKFLOWS.includes(b.request.model ?? "");

/** A shot's request moved to `model` (Generate from a frame, the dialog's Model): a Code model keeps its own
 * request.code or starts with `style`; any other model drops it (studio: 422). */
export function withModel(req: MagicRequest, model: string, style?: string): MagicRequest {
  const { code, ...rest } = req;
  const keep = CODE_WORKFLOWS.includes(model)
    ? code?.style || !style
      ? code
      : { ...code, style }
    : undefined;
  return { ...rest, model, ...(keep && { code: keep }) };
}

/** Code in GET /magic/kinds (`MagicModel.code`), undefined when studio lists none. */
export const codeModel = (kinds: Kinds | null) =>
  kindOf(kinds, "video")?.models.find((m) => m.code);

/** A style no longer on (its pack off): its card, faded, from its id alone. */
export function offStyleOf(id?: string): Style | undefined {
  if (!id) return undefined;
  const [pack, name] = id.split("/");
  return {
    pack,
    name,
    version: "",
    title: name,
    dim: "2d",
    for: "",
    thumb_url: "",
    options: [],
    inputs: [],
    texts: [],
  };
}

/** The shared form (lib/code CodeForm) of a block's request.code: only the options it sets, its texts (rows as
 * credits), the prompt. */
export function formOf(style: Style | undefined, c: MagicCode | undefined, prompt = ""): CodeForm {
  const options: Record<string, Raw> = {};
  for (const p of style?.options ?? [])
    if (c?.options && p.name in c.options) options[p.name] = toRaw(c.options[p.name], p);
  const texts: CodeForm["texts"] = {};
  for (const [k, v] of Object.entries(c?.texts ?? {}))
    texts[k] = formText(v, style?.texts.find((t) => t.name === k)?.rows);
  return { ...NEW_FORM, style: c?.style ?? "", options, texts, prompt, stills: !!c?.stills_first };
}

/** request.code from the form: the options it set (a value the control can't read is left out: the style's default),
 * the filled texts, its inputs and Stills first kept. Only what changed is written, so opening a block changes nothing
 * (its out-of-date hash reads them as written). */
export function codeOf(style: Style, f: CodeForm, was: MagicCode | undefined): MagicCode {
  const options: Record<string, string | number | boolean> = {};
  for (const p of style.options) {
    if (!(p.name in f.options)) continue;
    const r = readValue(p, f.options[p.name]);
    if (!("error" in r)) options[p.name] = r.value as string | number | boolean;
  }
  const texts = textsOf(style, f);
  const out: MagicCode = { ...was, style: `${style.pack}/${style.name}` };
  if (Object.keys(options).length) out.options = options;
  else delete out.options;
  if (Object.keys(texts).length) out.texts = texts;
  else delete out.texts;
  return out;
}

/** What the board picks can fill a style input of `accepts`: pictures (an asset's, a shot's first or last frame, a
 * still's or frame's take), a shot's video, a line's, cue's or sound's audio. */
export function inputPicks(d: Doc, self: string, accepts: string): Ref[] {
  const out: Ref[] = [];
  for (const b of d.blocks) {
    if (b.id === self) continue;
    if (accepts === "image") {
      if (b.kind === "video")
        out.push({ block: b.id, part: "first" }, { block: b.id, part: "last" });
      else if (b.kind === "image" || b.kind === "frame") out.push({ block: b.id, part: "take" });
    } else if (
      accepts === "video" ? b.kind === "video" : ["voice", "music", "sound"].includes(b.kind)
    )
      out.push({ block: b.id, part: "take" });
  }
  if (accepts === "image")
    for (const a of d.assets) if (a.kind !== "freeform") out.push({ asset: a.id });
  return out;
}

/** What the writer reads, as the Brief line opens it (studio's codeBrief): the scene over its start, the beats of its
 * frame, the scene's cast, props and places with their notes, the Look's words and palette when its parts are on. */
export function briefOf(d: Doc, b: Block) {
  const scene = sceneAt(d, b.at);
  const frame =
    (b.from_frame && d.blocks.find((x) => x.id === b.from_frame && x.kind === "frame")) ||
    d.blocks.find((x) => x.kind === "frame" && x.at <= b.at && b.at < end(x));
  const cast = (scene?.request.refs ?? []).flatMap((r) =>
    "asset" in r ? d.assets.filter((a) => a.id === r.asset) : [],
  );
  const l = lookFor(d, b);
  const parts = lookParts(d, b);
  const look =
    l && (parts.words || parts.palette)
      ? { words: parts.words ? l.words.trim() : "", palette: parts.palette ? l.palette : [] }
      : undefined;
  return {
    scene: scene && {
      heading: scene.request.heading?.trim() || scene.name.split(" · ")[0],
      text: scene.request.text?.trim() ?? "",
    },
    panels: frame?.request.panels?.length ?? 0,
    cast: cast as Asset[],
    look,
  };
}

/** The Brief line: "EXT. BUS STOP · 2 panels · @mara · Look"; "Prompt only" with nothing from the board. */
export function briefLine(br: ReturnType<typeof briefOf>): string {
  const parts = [
    br.scene?.heading.split(" – ")[0],
    br.panels ? `${br.panels} panel${br.panels > 1 ? "s" : ""}` : "",
    ...br.cast.slice(0, 2).map((a) => `@${a.handle}`),
    br.cast.length > 2 ? `+${br.cast.length - 2}` : "",
    br.look ? "Look" : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Prompt only";
}

/** A block's held code run still going (its step, stills, tokens), newest first; undefined with none. */
export const codeRunOf = (runs: BlockRun[], block: string) =>
  runs.findLast(
    (r) => r.block === block && !!r.code && (r.status === "queued" || r.status === "running"),
  );

/** A block's newest code run that failed while written and kept its page (Fix makes a new shot from it). */
export const keptRunOf = (runs: BlockRun[], block: string) => {
  const r = runs.findLast((x) => x.block === block && !!x.code);
  return r?.status === "failed" && r.code?.kept ? r : undefined;
};

/** A code run's badge (MagicCodeShots frame 1): Writing, Stills · waiting, Rendering 3/8. */
export function codeStepText(c: RunCode): { cls: "run" | "wait"; text: string } {
  if (c.step === "wait") return { cls: "wait", text: "Stills · waiting" };
  if (c.step === "render")
    return {
      cls: "run",
      text: c.chunks ? `Rendering ${c.chunks.done}/${c.chunks.of}` : "Rendering",
    };
  return { cls: "run", text: "Writing" };
}

/** The Run card's Code rows (frame 5): GPU (every run's render time), Code "3 · write ≈ 7 min", Tokens; `wait` "1 waits
 * for a writer" (amber). No rows with no Code shot in it. */
export function planCodeRows(p: Plan): { rows: [string, string][]; wait: string } {
  const code = p.blocks.filter((b) => b.code && !b.reason);
  if (!code.length) return { rows: [], wait: "" };
  const write = code.reduce((n, b) => n + b.code!.write_s, 0);
  const tokens = p.tokens ?? code.reduce((n, b) => n + b.code!.tokens, 0);
  const rows: [string, string][] = [];
  if (p.seconds != null) rows.push(["GPU", `≈ ${durText(Math.max(p.seconds - write, 0))}`]);
  rows.push(
    ["Code", write ? `${code.length} · write ≈ ${durText(write)}` : `${code.length}`],
    ["Tokens", tokensText(tokens)],
  );
  const n = p.writers_busy ?? 0;
  return { rows, wait: n ? `${n} wait${n > 1 ? "" : "s"} for a writer` : "" };
}
