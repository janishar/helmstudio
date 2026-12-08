// Export settings (alpha.11 row 10, plan 61; docs/mock/ExportSettings.dc.html; contracts/README.md, Timeline: export
// settings): the presets, the sizes and bit rates the chips show, and the request a chip change sends. Studio resolves
// and plans; these only label what it will do.
import type { S } from "@/lib/api";
import { stored } from "@/lib/hydrated";

export type Settings = S<"ExportSettings">;
export type Resolved = S<"ExportSettingsResolved">;
export type Preset = Resolved["preset"];
export type Encoder = S<"ExportPlan">["hosts"][number]["encoders"][number];

export const PRESETS: [Preset, string][] = [
  ["match", "Match sequence"],
  ["youtube_1080p", "YouTube 1080p"],
  ["youtube_4k", "YouTube 4K"],
  ["reel", "Reel 9:16"],
  ["prores_master", "ProRes master"],
];
export const presetLabel = (p: Preset) => PRESETS.find(([id]) => id === p)?.[1] ?? "Match sequence";

/** Reel is for 9:16 sequences only (w × 16 = h × 9). */
export const is916 = (t: { width: number; height: number }) => t.width * 16 === t.height * 9;

/** The last preset exported (browser storage), Reel falling back to Match on a sequence that is not 9:16. */
const KEY = "helm.export.preset";
export function lastPreset(t?: { width: number; height: number }): Preset {
  const p = stored.get(KEY);
  const ok = PRESETS.find(([id]) => id === p)?.[0] ?? "match";
  return ok === "reel" && (!t || !is916(t)) ? "match" : ok;
}
export const savePreset = (p: Preset) => stored.set(KEY, p);

const BOX = { "720p": [1280, 720], "1080p": [1920, 1080], "4k": [3840, 2160] } as const;
/** A size's frame: the sequence's shape fitted in its box (turned for portrait), even sides. */
export function sizeOf(
  size: Resolved["size"],
  t: { width: number; height: number },
): [number, number] {
  if (size === "sequence") return [t.width, t.height];
  let [bw, bh]: number[] = [...BOX[size]];
  if (t.height > t.width) [bw, bh] = [bh, bw];
  const k = Math.min(bw / t.width, bh / t.height);
  return [2 * Math.round((t.width * k) / 2), 2 * Math.round((t.height * k) / 2)];
}

/** plan 62 TD1: what each preset makes, beside its row ("1280×720 · 24", "1920×1080", "9:16 only", ".mov"). */
export function presetMeta(p: Preset, t: { width: number; height: number; fps: number }): string {
  if (p === "reel") return "9:16 only";
  if (p === "prores_master") return ".mov";
  const [w, h] = sizeOf(p === "match" ? "sequence" : p === "youtube_4k" ? "4k" : "1080p", t);
  return p === "match" ? `${w}×${h} · ${+t.fps.toFixed(2)}` : `${w}×${h}`;
}

const MBPS = {
  "720p": [2.5, 5, 7.5, 10],
  "1080p": [4, 8, 12, 16],
  "4k": [20, 40, 50, 60],
} as const;
export const QUALITIES = ["small", "auto", "high", "max"] as const;
/** H.264 / HEVC Mb/s: the output's size class (its short side), × 1.5 over 30 fps, 1–100. */
export function mbps(q: (typeof QUALITIES)[number], w: number, h: number, fps: number): number {
  const s = Math.min(w, h);
  const row = MBPS[s <= 720 ? "720p" : s <= 1080 ? "1080p" : "4k"];
  const v = row[QUALITIES.indexOf(q)] * (fps > 30 ? 1.5 : 1);
  return Math.min(100, Math.max(1, v));
}

export const CODECS: Record<Resolved["video"], { label: string; encoders: Encoder[] }> = {
  h264: { label: "H.264", encoders: ["h264_videotoolbox", "h264_nvenc", "libx264"] },
  hevc: { label: "H.265", encoders: ["hevc_videotoolbox", "hevc_nvenc", "libx265"] },
  prores: { label: "ProRes 422 HQ", encoders: ["prores_ks"] },
};
const ENCODER_LABEL: Record<Encoder, string> = {
  h264_videotoolbox: "VideoToolbox",
  hevc_videotoolbox: "VideoToolbox",
  h264_nvenc: "NVENC",
  hevc_nvenc: "NVENC",
  libx264: "libx264",
  libx265: "libx265",
  prores_ks: "ProRes",
};

/** Runs on: each live host once, with the label of its first encoder for the codec (null: it can't). */
export function hostsFor(
  hosts: S<"ExportPlan">["hosts"],
  video: Resolved["video"],
): { host: string; encoder: string | null }[] {
  const out = new Map<string, string | null>();
  for (const h of hosts) {
    if (out.get(h.host)) continue;
    const e = h.encoders.find((x) => CODECS[video].encoders.includes(x));
    out.set(h.host, e ? ENCODER_LABEL[e] : null);
  }
  return [...out].map(([host, encoder]) => ({ host, encoder }));
}

/** The request a chip change sends: the resolved settings with that change (studio echoes them back). Into or out
 * of ProRes the container goes back to the codec's default (ProRes: .mov; else .mp4). */
export function changed(s: Resolved, change: Partial<Settings>): Settings {
  const prores = s.video === "prores" || change.video === "prores";
  return {
    preset: s.preset,
    video: s.video,
    ...(prores ? {} : { container: s.container }),
    size: s.size,
    fps: s.fps,
    quality: s.quality ?? "auto",
    audio: s.audio,
    range: s.range,
    ...change,
  };
}

/** "440 MB", "9.3 GB", "37 GB". */
export function bytes(b: number): string {
  if (b < 1e9) return `${b < 1e7 ? (b / 1e6).toFixed(b < 1e5 ? 2 : 1) : Math.round(b / 1e6)} MB`;
  return `${b < 1e10 ? (b / 1e9).toFixed(1) : Math.round(b / 1e9)} GB`;
}
