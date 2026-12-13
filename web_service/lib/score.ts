// Plan 69 phase 5: a YuE2 take's ABC score as the Score editor reads it (RedesignTakeDialogs G19). The same rules as
// studio's GET …/takes/{id}/score, so the Sections and Tempo follow the text as it is typed.

export type Section = { name: string; line: number };

// studio's scoreSection (api/studio/score.go), copied as it is: both tests read the same sample lines
const SECTION = /^(?:%\s+\[?([A-Za-z][\w '-]*?)\]?|%%\s*\[([^\]]+)\]|P:\s*(.+?))\s*$/;
const TEMPO = /^Q:\s*(?:\d+\/\d+\s*=\s*)?(\d+)/;

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** The section markers in order (`% name` with a letter first, `%% [name]`, `P:name`; the name without %, brackets,
 * first letter upper, the rest lower) with their line (from 1). Studio's rule. */
export function sectionsOf(abc: string): Section[] {
  return abc
    .split("\n")
    .flatMap((l, i) => {
      const m = SECTION.exec(l.trim());
      const name = m && ((m[1] ?? "") + (m[2] ?? "") + (m[3] ?? "")).trim();
      return name && new TextEncoder().encode(name).length <= 60 ? [{ name: titleCase(name), line: i + 1 }] : [];
    })
    .slice(0, 200);
}

/** The first `Q:` line's BPM (`Q:1/4=92` and `Q:92` are 92), kept only 20-400; null otherwise. */
export function tempoOf(abc: string): number | null {
  const l = abc.split("\n").find((x) => /^Q:/.test(x.trim()));
  const n = Number(l && TEMPO.exec(l.trim())?.[1]);
  return n >= 20 && n <= 400 ? n : null;
}

/** Plan 81 (AceMusic AM1f): where bar `n` ends, in seconds, from the first `M:` (4/4 when absent or `C`) and `Q:`
 * (its beat unit, else 1/4); null without a tempo. "Bar 36 · 1:04" at 4/4, Q:1/4=136. */
export function barEnd(abc: string, n: number): number | null {
  const bpm = tempoOf(abc);
  if (!bpm) return null;
  const head = (tag: string) => abc.split("\n").find((x) => x.trim().startsWith(tag))?.trim() ?? "";
  const frac = (s: string | undefined, d: number) => {
    const m = /^(\d+)\/(\d+)/.exec(s ?? "");
    return m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : d;
  };
  const metre = frac(head("M:").slice(2).trim(), 1);
  const unit = frac(/^Q:\s*(\d+\/\d+)\s*=/.exec(head("Q:"))?.[1], 1 / 4);
  return ((n * metre) / unit) * (60 / bpm);
}

/** The ABC with its first `Q:` line set to `bpm` (its note length kept); without one, `Q:1/4=<bpm>` before `K:`. */
export function withTempo(abc: string, bpm: number): string {
  const lines = abc.split("\n");
  const i = lines.findIndex((l) => /^Q:/.test(l.trim()));
  if (i >= 0) {
    const unit = /^Q:\s*(\d+\/\d+)\s*=/.exec(lines[i].trim())?.[1];
    lines[i] = unit ? `Q:${unit}=${bpm}` : `Q:${bpm}`;
  } else {
    const k = lines.findIndex((l) => /^K:/.test(l.trim()));
    lines.splice(k >= 0 ? k : 0, 0, `Q:1/4=${bpm}`);
  }
  return lines.join("\n");
}

/** A failed render's reason as the runner raises it ("Bar 12: 5 beats"), a leading "score: " dropped. */
export const checkReason = (error: string | null | undefined) =>
  (error ?? "").replace(/^score:\s*/i, "");
