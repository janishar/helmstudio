// A video block's references (API 1.116, plan 45, docs/mock/MagicReferences.dc.html): each pick's kind as the run
// sends it (a picture, a shot's video take, a voice, music or sound take), its tag numbered per kind ("Video 1"), the
// count line, the pack's limits said before Run, and the prompt's tags rewritten when the references change.
import {
  AUDIO_KINDS,
  shown,
  turnTakes,
  type Doc,
  type MagicRequest,
  type Ref,
  type Takes,
} from "@/lib/magic";
import type { Model } from "@/lib/magic-standard";

export type Limits = NonNullable<Model["refs"]>;
export type RefKind = "image" | "video" | "audio";

/** A pick's key (the request form's). */
export const refKey = (r: Ref) =>
  "asset" in r
    ? `a:${r.asset}${r.part ? `:${r.part}` : ""}`
    : `b:${r.block}:${r.part}${r.part === "turn" ? `:${r.turn}` : ""}`;

/** An asset's voice or a dialogue's line (API 1.120): a sound on a model that takes sounds, else kept, not sent. */
export const isVoice = (r: Ref) => r.part === "voice" || r.part === "turn";

const WORD: Record<RefKind, string> = { image: "Picture", video: "Video", audio: "Audio" };

/** How a pick goes on a model with these limits: a block's whole take of a kind the model takes as itself, every
 * other pick (an asset, a first or last frame, a still) a picture. */
export function refKind(d: Doc, takes: Takes, r: Ref, lim?: Limits): RefKind {
  if (isVoice(r)) return lim?.audios ? "audio" : "image";
  if ("asset" in r || r.part !== "take") return "image";
  const b = d.blocks.find((x) => x.id === r.block);
  if (!b) return "image";
  const k =
    shown(b, takes)?.kind ??
    (b.kind === "video" ? "video" : AUDIO_KINDS.includes(b.kind) ? "audio" : "image");
  if (k === "video" && lim?.videos) return "video";
  if (k === "audio" && lim?.audios) return "audio";
  return "image";
}

/** Each pick's kind and tag, in order: "<Picture 1>" in the prompt, "Picture 1" on its thumbnail. */
export function refTags(d: Doc, takes: Takes, refs: Ref[], lim?: Limits) {
  const n: Record<RefKind, number> = { image: 0, video: 0, audio: 0 };
  return refs.map((r) => {
    const kind = refKind(d, takes, r, lim);
    const i = ++n[kind];
    const mention = lim?.mentions[kind] ?? `<${WORD[kind]} {n}>`;
    const tag = mention.replace("{n}", String(i));
    return { r, kind, tag, label: tag.replace(/^<|>$/g, "") };
  });
}

/** The seconds a take pick is read for (its first max_s), 0 unknown; a short sound as studio reads it, padded with
 * silence to `audio_pad_s` (API 1.117-1.118). */
function readS(d: Doc, takes: Takes, r: Ref, lim: Limits) {
  if (!("block" in r)) return 0;
  const b = d.blocks.find((x) => x.id === r.block);
  const t = b && (r.part === "turn" ? turnTakes(b, takes, d)[r.turn] : shown(b, takes));
  const s = t?.duration ?? 0;
  const pad =
    s > 0 && lim.audio_pad_s && refKind(d, takes, r, lim) === "audio" ? lim.audio_pad_s : 0;
  return Math.min(Math.max(s, pad), lim.max_s ?? Infinity);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const s1 = (s: number) => s.toFixed(1);

/** "4 of 12 · 2 pictures (of 9), 1 video, 1 sound · 9.0 s of 15 s video" (MagicReferences 1). */
export function countLine(d: Doc, takes: Takes, refs: Ref[], lim: Limits): string {
  const tags = refTags(d, takes, refs, lim);
  const of = (k: RefKind) => tags.filter((t) => t.kind === k);
  const parts = [`${plural(of("image").length, "picture")} (of ${lim.images})`];
  if (of("video").length) parts.push(plural(of("video").length, "video"));
  if (of("audio").length) parts.push(plural(of("audio").length, "sound"));
  const out = [`${refs.length} of ${lim.total}`, parts.join(", ")];
  for (const [k, word] of [
    ["video", "video"],
    ["audio", "sound"],
  ] as const) {
    const s = of(k).reduce((sum, t) => sum + readS(d, takes, t.r, lim), 0);
    if (s > 0 && lim.max_s) out.push(`${s1(s)} s of ${lim.max_s} s ${word}`);
  }
  return out.join(" · ");
}

const name = (d: Doc, id: string) =>
  d.blocks.find((x) => x.id === id)?.name.split(" · ")[0] ?? "A block";

/** The first of the pack's limits the references break, said before Run (MagicReferences 2), undefined when none. */
export function refLimit(d: Doc, takes: Takes, refs: Ref[], lim: Limits): string | undefined {
  for (const r of refs) {
    if ("asset" in r) {
      const a = d.assets.find((x) => x.id === r.asset);
      if (a && r.part === "voice" && !a.voice_id)
        return `${a.name} has no voice: design one first, or pick one of ${a.name}'s lines.`;
      continue;
    }
    const b = d.blocks.find((x) => x.id === r.block);
    if (b && r.part === "turn") {
      // API 1.120: line N is 0-based in the request, "line N+1" in words (as the dialog's Line 1)
      if (!turnTakes(b, takes, d)[r.turn])
        return `${name(d, b.id)}'s line ${r.turn + 1} has no take to use yet: run it first, or take it off.`;
      continue;
    }
    // as studio's shownTake: its pinned take, else its latest, even one made by another block's run (not in takes)
    if (b && !(b.pinned ?? b.takes.at(-1)))
      return `${name(d, b.id)} has no take to use yet: run it first, or take it off.`;
  }
  const tags = refTags(d, takes, refs, lim);
  const count = (k: RefKind) => tags.filter((t) => t.kind === k).length;
  const over = (n: number, max: number, one: string, many?: string) =>
    n > max ? `${plural(n, one, many)}: at most ${max}. Take one off to run.` : undefined;
  const why =
    over(count("image"), lim.images, "picture") ??
    over(count("video"), lim.videos, "video") ??
    over(count("audio"), lim.audios, "sound") ??
    over(refs.length, lim.total, "reference");
  if (why) return why;
  if (lim.audio_needs_picture && count("audio") && !count("image") && !count("video"))
    return "A sound needs a picture or a video reference too.";
  for (const [k, word] of [
    ["video", "Video"],
    ["audio", "Sound"],
  ] as const) {
    const of = tags.filter((t) => t.kind === k);
    const s = of.reduce((sum, t) => sum + readS(d, takes, t.r, lim), 0);
    if (lim.max_s && s > lim.max_s + 1e-9) {
      // the last pick of known length (an asset's voice reads as unknown, 0)
      const last = of.filter((t) => readS(d, takes, t.r, lim) > 0).at(-1)!.r as Ref & {
        block: string;
      };
      return `${word} references read ${s1(s)} s: at most ${lim.max_s} s in all. ${name(d, last.block)} is read from its first ${s1(readS(d, takes, last, lim))} s.`;
    }
  }
  return undefined;
}

/** "Turbo Ref LoRA" or "Turbo 4 Ref LoRA" when a references run picks it (the pack's addons_with: the Turbo LoRA with any reference),
 * undefined else. */
export function refsAddon(m: Model | undefined, req: MagicRequest): string | undefined {
  const lora = m?.advanced.find((p) => p.path.endsWith(".lora"));
  if (!m?.refs?.videos || !lora || !req.refs?.length) return undefined;
  const v = String(req.advanced?.[lora.path] ?? lora.param.default);
  return ({ turbo: "Turbo Ref LoRA", turbo4: "Turbo 4 Ref LoRA" } as Record<string, string>)[v];
}

/** The prompt with its tags renumbered after the references changed from `before` to `after` (a removed one's tag
 * goes); text that is no tag of `before` stays. */
export function retag(
  prompt: string,
  before: { r: Ref; tag: string }[],
  after: { r: Ref; tag: string }[],
) {
  const now = new Map(after.map((t) => [refKey(t.r), t.tag]));
  const map = new Map(before.map((t) => [t.tag, now.get(refKey(t.r)) ?? ""]));
  // one pass, so "<Video 2>" → "<Video 1>" is not then read again; a removed tag goes with the space before it
  return prompt.replace(/ ?<[A-Z][a-z]+ \d+>/g, (m) => {
    const tag = m.trimStart();
    if (!map.has(tag)) return m;
    const v = map.get(tag)!;
    return v ? m.slice(0, m.length - tag.length) + v : "";
  });
}
