// The shapes that cross files: stack.json, settings.json, the step runner's commands and context, and what goes
// over the bridge to the windows' pages (ui/preload.ts). Types only: nothing here is emitted.

export interface Vm {
  cpus: number;
  memoryGB: number;
  diskGB: number;
}
export type VmKey = keyof Vm;
// [lowest, highest] per key; no highest when it cannot be read (the free disk)
export type VmLimits = Record<VmKey, [number, number | null]>;

export interface RunnerCfg {
  env: string;
  venv: string;
  healthPort: number;
}

export interface VenvCfg {
  name: string;
  project: string;
  extras: string[];
}

// stack.json; `local` is set by imagesCfg (HELMSTUDIO_LOCAL_IMAGES=1)
export interface Cfg {
  profile: string;
  vm: Vm;
  project: string;
  composeFiles: string[];
  composeEnv: Record<string, string>;
  studioUrl: string;
  natsPort: number;
  s3Port: number;
  s3Bucket: string;
  images: string[];
  venvs: VenvCfg[];
  runners: RunnerCfg[];
  minMacOS: number;
  minFreeGB: number;
  imagesDiskGB: number;
  defaultModelsDir: string;
  local?: boolean;
}

// settings.json, with its save()
export interface Settings {
  keepRunning: boolean;
  installed?: boolean;
  version?: string;
  modelsDir?: string;
  ports?: Record<string, number>;
  link?: string; // plan 83: the direct link address (validLink); none = off
  vm?: Partial<Vm>;
  diskWarnedAt?: number;
  bounds?: { x: number; y: number; width: number; height: number };
  theme?: string; // the studio's theme, for our windows (plan 62 S12)
  save(): void;
}

// ---------- the step runner

export interface RunOpts {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  stdin?: string;
  quiet?: boolean; // ctx.run: not in the log
}
export type Exec = (cmd: string, args: string[], opts?: RunOpts) => Promise<string>;

export interface Cmd {
  cmd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}
export interface PipeOpts {
  signal?: AbortSignal;
  onBytes?: (n: number) => void;
  onLine?: (line: string) => void;
}
export type Pipe = (a: Cmd, b: Cmd, opts?: PipeOpts) => Promise<void>;

// what a step's run gets
export interface Ctx {
  signal: AbortSignal;
  log: (line: string) => void;
  detail: (text: string) => void;
  progress: (fraction: number | null, detail?: string) => void;
  run: Exec;
  pipe: Pipe;
  ask: <T = unknown>(kind: string, data?: AskData, until?: (() => boolean) | null) => Promise<T>;
}

export interface Step {
  id: string;
  title: string;
  hint?: string;
  run: (c: Ctx) => unknown;
}

export type Status = 'todo' | 'run' | 'ask' | 'done' | 'fail';

// an Error with its own title (a check's words), shown over the step's hint
export type TitledError = Error & { title?: string; code?: string };

// ---------- what the pages show

// ctx.ask's data, per kind: admin {error} (the one account, plan 62 Tokens 5.4), models {dir}, port (a clash), drive {volume, dir}, disk {free, disk}
export interface AskData {
  error?: string | null;
  dir?: string;
  key?: string;
  label?: string;
  port?: number;
  holder?: string;
  suggest?: number | null;
  volume?: string;
  free?: number;
  disk?: string;
}

export interface StepView {
  id: string;
  title: string;
  status: Status;
  detail: string;
  progress: number | null;
}

export interface Snapshot {
  steps: StepView[];
  error: { step: string; title: string; message: string; detail: string } | null;
  ask: { kind: string; data: AskData } | null;
  tail: string[];
}

export interface Row {
  title: string;
  ok: boolean;
  state: string;
}

// the studio window's own page (2a, 2g) and 2b's window
export type Issue =
  | { kind: 'down'; at: string; rows: Row[] }
  | { kind: 'load'; code: string; url: string; crashed?: boolean }
  | RunnerIssue;
export interface RunnerIssue {
  kind: 'runner';
  env: string;
  what: 'keeps' | 'nostart';
  cause: string | null;
  lines: string[];
  busy: boolean;
}

// the setup page's state: the steps with the mode and version, and/or an issue
export type Snap = Snapshot & { mode: string; version: string };
export type PageSnap = Partial<Snap> & { issue?: Issue | null };

export interface Release {
  version: string;
  page: string;
  notes: string[];
  dmg: { name: string; url: string; size: number };
  sums: string;
}

export type UpdState =
  | 'checking'
  | 'none'
  | 'checkfail'
  | 'available'
  | 'download'
  | 'verify'
  | 'ready'
  | 'installing'
  | 'dlfail'
  | 'sumfail'
  | 'installfail';
export interface Upd {
  state: UpdState;
  release: Release | null;
  got: number;
  error: string | null;
}
export type UpdSnap = Upd & { current: string };

export interface VmState {
  vm: Vm;
  defaults: Vm;
  limits: VmLimits;
}

// window.helm: the setup, update and settings pages' calls (ui/preload.ts)
export interface HelmApi {
  onUpdate(cb: (snap: PageSnap | null) => void): void;
  hello(): Promise<PageSnap | null>;
  answer(kind: string, value: unknown): void;
  chooseFolder(current?: string): Promise<string | null>;
  showLog(): void;
  retry(): void;
  act(name: string): void;
  onUpd(cb: (u: UpdSnap) => void): void;
  updHello(): Promise<UpdSnap>;
  upd(action: string): void;
  vmHello(): Promise<VmState>;
  vmSave(vm: Record<string, string>): Promise<{ error?: string; later?: boolean; restart?: boolean }>;
  // the studio's theme changed (plan 62 S12)
  onTheme(cb: (theme: string) => void): void;
  // Settings' Claude Code row (plan 63 phase H): its state; connect | disconnect | get
  ccHello(): Promise<CcState>;
  cc(action: string): Promise<void>;
  onCc(cb: (s: CcState) => void): void;
}
export type CcState = { state: 'off' | 'busy' | 'on' | 'none' | 'failed'; reason?: string };

declare global {
  interface Window {
    helm: HelmApi;
  }
}
