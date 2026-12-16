// The Mac app's error-state rules (docs/mock/Desktop.dc.html, "Error states", frames 2a–2h and "choices made"): pure,
// so the tests pin them. The windows, the tray and the steps that use them are in main.js and stack.js.
import { X509Certificate } from 'node:crypto';
import type { Cfg, Vm, VmKey, VmLimits } from './types';

const MIN = 60000;

// 2b: the wait before a stopped runner's restart n (0-based, n in a row): 2, 4, 8, 16, 32 s, then every minute
const backoff = (n: number): number => (n < 5 ? 2000 * 2 ** n : MIN);

// 2b: a runner stopped (any exit code counts). The stops of the last 10 minutes, this one included; at 5 it is not
// restarted again. "nostart" when every one of them came within 5 s of its start (it never really ran)
export interface Stop {
  at: number;
  quick: boolean;
}
function stopped(stops: Stop[], now: number, quick: boolean) {
  const recent = [...stops, { at: now, quick }].filter((s) => now - s.at < 10 * MIN);
  const giveUp = recent.length >= 5;
  return { stops: recent, giveUp, nostart: giveUp && recent.every((s) => s.quick) };
}

// 2a: a probe's answer counts for any status under 500 (studio's 401 is an answer; Kong's 502 or 503 is not)
const answers = (status: unknown): boolean => typeof status === 'number' && Number.isInteger(status) && status < 500;

// 2a: the stack check. The window after 3 misses in a row (the web's own banner shows before that); one
// notification per outage, none again within 10 minutes of the last. `every`: 20 s, 5 s after a miss
class Outage {
  misses: number;
  since: number | null;
  notified: number;

  constructor() {
    this.misses = 0;
    this.since = null;
    this.notified = -Infinity;
  }

  record(ok: boolean, now: number) {
    if (ok) {
      this.misses = 0;
      this.since = null;
      return { down: false, notify: false };
    }
    if (!this.misses++) this.since = now;
    const notify = this.misses === 3 && now - this.notified >= 10 * MIN;
    if (notify) this.notified = now;
    return { down: this.misses >= 3, notify };
  }

  get every() {
    return this.misses ? 5000 : 20000;
  }
}

// 2e: at every start. Under 2 GB stops (as the first open's check does); under 10 GB warns at most once a day ("low"
// when it warned already today: the tray's sub line still says it)
const diskRule = (freeGB: number, warnedAt: number | undefined, now: number) =>
  freeGB < 2 ? 'stop' : freeGB < 10 ? (now - (warnedAt || 0) >= 24 * 60 * MIN ? 'warn' : 'low') : 'ok';

// 2f: Quit asks only when the stack will stop (the menu bar's Quit, or ⌘Q with Keep running off) and runs are going;
// never for a shutdown, a log out or an update's restart
const quitAsks = ({ via, keepRunning, runs }: { via: string; keepRunning: boolean; runs: number }) => runs > 0 && (via === 'menu' || (via === 'cmdq' && !keepRunning));

// 2c: the host ports the app's stack and runners listen on (stack.json), with the words for the port field
export interface HostPort {
  key: string;
  label: string;
  port: number;
}
function hostPorts(cfg: Cfg): HostPort[] {
  const stack = [
    ['KONG_HTTPS_PORT', 'the studio'],
    ['KONG_HTTP_PORT', 'the studio over http'],
    ['POSTGRES_HOST_PORT', 'Postgres'],
    ['NATS_HOST_PORT', 'NATS'],
    ['S3_HOST_PORT', 'storage'],
    ['S3_TLS_HOST_PORT', 'storage over TLS'],
  ].map(([key, label]): HostPort => ({ key, label, port: Number(cfg.composeEnv[key]) }));
  return [...stack, ...cfg.runners.map((r) => ({ key: `runner:${r.env}`, label: `the ${r.env} runner`, port: r.healthPort }))];
}

// 2c: the ports a user picked (settings.ports, keyed as hostPorts) into the config, in place: compose's variables, the
// studio's address, the runners' NATS, S3 and health ports
function applyPorts(cfg: Cfg, ports: Record<string, unknown> | undefined = {}) {
  for (const [key, port] of Object.entries(ports || {})) {
    if (!validPort(port)) continue; // settings.json edited by hand
    if (key.startsWith('runner:')) {
      const r = cfg.runners.find((x) => x.env === key.slice(7));
      if (r) r.healthPort = port;
      continue;
    }
    cfg.composeEnv[key] = `${port}`;
    if (key === 'KONG_HTTPS_PORT') cfg.studioUrl = cfg.composeEnv.PUBLIC_BASE_URL = `https://127.0.0.1:${port}`;
    if (key === 'NATS_HOST_PORT') cfg.natsPort = port;
    if (key === 'S3_HOST_PORT') cfg.s3Port = port;
  }
  return cfg;
}

const validPort = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1024 && n <= 65535;

// Plan 83 (direct link): the one address the stack also listens on for other machines' runners (NATS TLS 4443, storage
// 8334), a tailnet or .local name or a LAN IPv4. Never empty, 0.0.0.0, a wildcard or a path: it is a bind address.
// Returns the address as kept (names lower-cased), or null when it is not one
function validLink(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const a = v.trim().toLowerCase();
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (octets) {
    const n = octets.slice(1).map(Number);
    return n.every((x) => x <= 255) && n[0] !== 0 && n[0] < 224 ? a : null; // not 0.x (any), multicast or broadcast
  }
  if (a.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(a)) return null;
  return /[a-z]/.test(a.slice(a.lastIndexOf('.') + 1)) ? a : null; // a name ends in a letter; digits only is a bad IP
}

// the link on the config, in place: STACK_LINK (make-secrets' cert name, studio's HostList.link, link.yml's bind) and
// the compose file that opens the two ports; off (null) removes both
const LINK_FILE = 'deploy/compose/link.yml';
function applyLink(cfg: Cfg, link: string | null | undefined) {
  const a = validLink(link);
  cfg.composeFiles = cfg.composeFiles.filter((f) => f !== LINK_FILE);
  if (a) {
    cfg.composeEnv.STACK_LINK = a;
    cfg.composeEnv.STACK_LINK_BIND = '127.0.0.1'; // in the VM the address does not exist: main.ts forwards it (forward.ts)
    cfg.composeFiles.push(LINK_FILE);
  } else (delete cfg.composeEnv.STACK_LINK, delete cfg.composeEnv.STACK_LINK_BIND);
  return cfg;
}

// 2c: the first port another app holds, with its name and the next free port to suggest; null when all are free.
// holder(port) -> null (free) | {name, ours}: one our own VM or runners hold is free for this check
export type Holder = { name: string | null; ours: boolean } | null;
async function portClash(ports: HostPort[], holder: (port: number) => Promise<Holder>) {
  for (const p of ports) {
    const h = await holder(p.port);
    if (!h || h.ours) continue;
    const used = new Set(ports.map((x) => x.port));
    let suggest: number | null = null;
    for (let n = p.port + 1; n <= 65535 && !suggest; n++) if (!used.has(n) && !(await holder(n))) suggest = n;
    return { ...p, holder: h.name || 'another app', suggest };
  }
  return null;
}

// `lsof -Fpc` → the first listener's pid and command name
function lsofHolder(out: string) {
  const pid = /^p(\d+)$/m.exec(out || '')?.[1];
  return pid ? { pid: Number(pid), name: /^c(.+)$/m.exec(out)?.[1] || null } : null;
}

// 2d: the volume a models folder is on, when that volume is not mounted ("/Volumes/T9/…" without /Volumes/T9)
const missingVolume = (dir: string | undefined, exists: (p: string) => boolean) => {
  const m = /^\/Volumes\/([^/]+)/.exec(dir || '');
  return m && !exists(`/Volumes/${m[1]}`) ? m[1] : null;
};

// The VM's size (owner, 2026-11-29: "can i customize from the app"): settings.vm over stack.json's vm. A hand-edited
// value that is not a whole number is left out; the disk never below stack.json's (Colima can only grow it)
const VM_KEYS: VmKey[] = ['cpus', 'memoryGB', 'diskGB'];
function vmOf(base: Vm, vm: Partial<Vm> | undefined = {}): Vm {
  const out = { ...base };
  for (const k of VM_KEYS) {
    const n = vm?.[k];
    if (Number.isInteger(n) && n! >= 1) out[k] = n!;
  }
  out.diskGB = Math.max(base.diskGB, out.diskGB);
  return out;
}

// what this Mac allows: CPUs 2..cores, memory 2..(total - 4 GB, at least 2), disk from stack.json's or the VM's
// current disk (never lower: it cannot shrink) up to the free space (no top when it cannot be read)
function vmLimits({ cores, totalGB, freeGB, currentDiskGB, base }: { cores: number; totalGB: number; freeGB: number | null; currentDiskGB: number | null; base: Vm }): VmLimits {
  const dmin = Math.max(base.diskGB, currentDiskGB || 0);
  return {
    cpus: [2, Math.max(2, cores)],
    memoryGB: [2, Math.max(2, Math.floor(totalGB - 4))],
    diskGB: [dmin, freeGB == null ? null : Math.max(dmin, Math.floor(freeGB))],
  };
}

// the settings window's Save: null, or what is wrong in its words
function checkVm(vm: Partial<Vm> | null | undefined, limits: VmLimits): string | null {
  const names: Record<VmKey, [string, string]> = { cpus: ['CPUs', ''], memoryGB: ['Memory', ' GB'], diskGB: ['Disk', ' GB'] };
  for (const k of VM_KEYS) {
    const [lo, hi] = limits[k];
    const n = vm?.[k];
    const [name, unit] = names[k];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < lo || (hi != null && n > hi))
      return hi == null ? `${name}: ${lo}${unit} or more, a whole number.` : `${name}: ${lo} to ${hi}${unit}, a whole number.`;
  }
  return null;
}

// row 34: the studio over Kong's plain http port: the app's health checks and first sign-in (Node's fetch, which never
// trusts the stack's own cert). The window and its session use studioUrl (https with HTTP/2: one connection, no
// six-per-host wait)
const httpUrl = (cfg: Cfg) => `http://127.0.0.1:${cfg.composeEnv.KONG_HTTP_PORT}`;

// row 34: the studio session trusts exactly the stack's cert (deploy/secrets/stack_tls_cert, made by make-secrets in
// the app's folder) and only on the studio's host; anything else keeps Chromium's verdict. Only Kong holds its key, so
// the host's port adds nothing. ours: the cert file's PEM, null before it is made
function trustsCert(host: string, presented: string, ours: string | null, studioUrl: string): boolean {
  if (!ours || host !== new URL(studioUrl).hostname) return false;
  try {
    return new X509Certificate(presented).fingerprint256 === new X509Certificate(ours).fingerprint256;
  } catch {
    return false;
  }
}

// plan 85 (open point 14): what the studio window's page may have. Electron grants every permission unless a handler
// says otherwise; the studio gets only what it uses: the mic (audio, never the camera) for the Mixer's Record, the
// clipboard (Copy, Paste) and fullscreen; every other origin and permission is denied. origin: the requester's
const STUDIO_PERMISSIONS = ['clipboard-sanitized-write', 'clipboard-read', 'fullscreen'];
function allowsPermission(permission: string, origin: string, studioUrl: string, mediaTypes?: string[]): boolean {
  let ours = false;
  try {
    ours = new URL(origin).origin === new URL(studioUrl).origin;
  } catch {} // not a URL
  if (!ours) return false;
  if (permission === 'media') return !!mediaTypes?.length && mediaTypes.every((t) => t === 'audio');
  return STUDIO_PERMISSIONS.includes(permission);
}

// colima start's arguments: vz, Docker, ports forwarded on 127.0.0.1 only (Lima's default; no --network-address). On
// a stopped VM Colima 0.10 applies new --cpu and --memory, grows the disk to --disk and ignores a smaller one
const colimaStart = (profile: string, { cpus, memoryGB, diskGB }: Vm) => [
  'start', '--profile', profile, '--vm-type', 'vz', '--arch', 'aarch64', '--runtime', 'docker',
  '--cpu', `${cpus}`, '--memory', `${memoryGB}`, '--disk', `${diskGB}`, '--mount-type', 'virtiofs',
];

export { vmOf, vmLimits, checkVm, colimaStart, backoff, stopped, answers, Outage, diskRule, quitAsks, hostPorts, applyPorts, validPort, validLink, applyLink, portClash, lsofHolder, missingVolume, httpUrl, trustsCert, allowsPermission };
