// Settings › You › Storage (plan 78, docs/mock/Storage.dc.html ST1-ST6): sizes in decimal GB (Finder's), the disk
// bars, the kind bar's parts and when the page asks for a measure.
import type { S } from "@/lib/api";

export type Storage = S<"Storage">;
export type HostStorage = S<"HostStorage">;
type Disk = HostStorage["disks"][number];

const GB = 1e9;
const HOUR = 3_600_000;

/** "0.4 GB", "140.6 GB"; `whole` rounds 100 GB and up to the GB ("642 GB": totals, kind rows, tags). */
export function gb(bytes: number, whole = false): string {
  if (bytes <= 0) return "0 GB";
  const g = bytes / GB;
  if (g < 0.05) return "<0.1 GB";
  return whole && g >= 99.95 ? `${Math.round(g)} GB` : `${g.toFixed(1)} GB`;
}

/** A disk's size as the mock writes it (whole GB, cut down: 994.66 GB is "994 GB"), "1 TB", "1.8 TB" from 1,000 GB. */
export function diskSize(bytes: number): string {
  const g = Math.floor(bytes / GB);
  return g < 1000 ? `${g} GB` : `${+(bytes / 1e12).toFixed(1)} TB`;
}

/** "229 GB free of 994 GB", or "Not connected". */
export const diskLine = (d: Disk) =>
  d.connected && d.total_bytes
    ? `${diskSize(d.free_bytes ?? 0)} free of ${diskSize(d.total_bytes)}`
    : "Not connected";

/** A disk bar's helmstudio and Other widths in % (the rest is free); helmstudio 0 while measuring. */
export function diskBar(d: Disk): [number, number] {
  const t = d.total_bytes ?? 0;
  if (!t) return [0, 0];
  const used = Math.max(0, t - (d.free_bytes ?? 0));
  const app = Math.min(d.app_bytes ?? 0, used);
  return [(app / t) * 100, ((used - app) / t) * 100];
}

/** "4,812". */
export const count = (n: number) => n.toLocaleString("en-US");

/** The hosts' measured_at, one string: it changes when any host's measure lands. */
export const stamp = (hosts?: HostStorage[]) => (hosts ?? []).map((h) => h.measured_at).join();

/** The latest measured_at of all hosts. */
export function latest(hosts?: HostStorage[]): string | undefined {
  return (hosts ?? [])
    .map((h) => h.measured_at)
    .filter((x): x is string => !!x)
    .sort()
    .at(-1);
}

/** Measure on open (decision 9): some host never measured or over an hour ago, and none measuring now. */
export function needsMeasure(hosts: HostStorage[] | undefined, now: number): boolean {
  if (!hosts?.length || hosts.some((h) => h.measuring)) return false;
  return hosts.some((h) => !h.measured_at || now - Date.parse(h.measured_at) > HOUR);
}

export type Kind = "models" | "takes" | "database" | "caches" | "app";
/** The kind bar's kinds: id, label, colour. */
export const KINDS: [Kind, string, string][] = [
  ["models", "Models", "var(--a1)"],
  ["takes", "Takes & media", "var(--kind-image)"],
  ["database", "Database", "var(--kind-sound)"],
  ["caches", "Caches", "var(--kind-voice)"],
  ["app", "App", "var(--t2)"],
];
/** A user's bar, by take kind (the API's order). */
export const TAKE_KINDS: Record<string, [string, string]> = {
  video: ["Video", "var(--kind-video)"],
  audio: ["Audio", "var(--kind-music)"],
  image: ["Images", "var(--kind-image)"],
  thumbnails: ["Thumbnails", "var(--t2)"],
};

/** Models on the drives that are connected (an unplugged drive's models are left out of the bar: ST6). */
export const modelsHere = (m: NonNullable<HostStorage["models"]>) =>
  m.bytes - m.disks.filter((d) => !d.connected).reduce((a, d) => a + d.bytes, 0);

/** A host section's kinds: bytes, null while it is being measured (shimmer), absent when it has none. Takes and the
 * database belong to the first section. `total` is null until every part is known (the bar waits). */
export function hostKinds(
  h: HostStorage | undefined,
  s: Storage,
  first: boolean,
): { parts: Partial<Record<Kind, number | null>>; total: number | null; unplugged: boolean } {
  const wait = h?.measuring ? null : undefined;
  const parts: Partial<Record<Kind, number | null>> = {
    models: h?.models ? modelsHere(h.models) : wait,
    takes: first ? s.takes.bytes : undefined,
    database: first ? s.database_bytes : undefined,
    caches: h?.caches ? h.caches.bytes : wait,
    app: h?.app ? h.app.bytes : wait,
  };
  for (const k of Object.keys(parts) as Kind[]) if (parts[k] === undefined) delete parts[k];
  const vals = Object.values(parts);
  const total = vals.includes(null) ? null : (vals as number[]).reduce((a, b) => a + b, 0);
  return { parts, total, unplugged: !!h?.models?.disks.some((d) => !d.connected) };
}

/** App's rows when it opens: runner envs, the rest of home, the VM (net), the bundle; they sum to app.bytes. */
export function appRows(a: NonNullable<HostStorage["app"]>): [string, number][] {
  const rows: [string, number][] = [];
  if (a.envs != null) rows.push(["Runner envs", a.envs]);
  if (a.home != null) rows.push(["Home", a.home - (a.envs ?? 0)]);
  if (a.home != null || a.bundle != null)
    rows.push(["VM", Math.max(0, a.bytes - (a.home ?? 0) - (a.bundle ?? 0))]);
  if (a.bundle != null) rows.push(["Bundle", a.bundle]);
  return rows.filter(([, b]) => b > 0);
}
