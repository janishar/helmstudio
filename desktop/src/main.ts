// helmstudio for Mac (docs/plan/31-mac-app.md): first open sets everything up, every open starts it, then one window
// on the app's Kong. Dock icon plus a menu-bar item; quitting keeps the background running (decision 2), Quit
// stops the runners, the stack and the VM.
// HELMSTUDIO_HOME moves the app's folder (a scratch run); HELMSTUDIO_FAKE=1 fakes every command (no VM, no Docker),
// HELMSTUDIO_FAKE_FAIL=<word> then fails one of them (the failed-step screen); HELMSTUDIO_UPDATE_URL (tests) points
// the update check at a fake releases list; HELMSTUDIO_HIDE=1 (tests) never shows a window.
import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, Tray, Menu, Notification, nativeImage, nativeTheme, shell, dialog, ipcMain, powerMonitor, session, systemPreferences } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { StepRunner, exec, pipe } from './steps';
import { layout, loadSettings, stackSteps, Runners, openMode, tailOf, type RunnerState } from './stack';
import * as updates from './update';
import { spellingOf, isWord } from './spelling';
import { localPath, tilde } from './folders';
import * as rules from './rules';
import { forward, listenAddress, LINK_PORTS, type Forwarder } from './forward';
import * as cc from './claude';
import shipped from '../stack.json';
import type { Cfg, Cmd, Exec, Issue, PageSnap, PipeOpts, RunnerIssue, RunOpts, Snap, Snapshot, TitledError, Upd } from './types';

const cfg: Cfg = shipped;

const home = process.env.HELMSTUDIO_HOME || path.join(app.getPath('appData'), 'helmstudio');
if (process.env.HELMSTUDIO_HOME) app.setPath('userData', path.join(home, 'electron'));
// the bundle's Resources when packaged (checked by path: `make run` is Electron from node_modules), else
// build/Resources (make resources) for `make run`
const res = __dirname.startsWith(process.resourcesPath) ? process.resourcesPath : path.join(__dirname, '..', 'build', 'Resources');
const fake = process.env.HELMSTUDIO_FAKE === '1';
let fakeFail: string | null | undefined = process.env.HELMSTUDIO_FAKE_FAIL; // fake mode: the first command line holding this word fails once
const p = layout(home, res);
const settings = loadSettings(p);
rules.applyPorts(cfg, settings.ports); // 2c: the ports picked when another app held one
rules.applyLink(cfg, settings.link); // plan 83: the direct link, if set
const logFile = path.join(p.logs, 'app.log');
const studioOrigin = () => new URL(cfg.studioUrl).origin;

const fakeExec = async (cmd: string, args: string[], { onLine = () => {}, signal }: RunOpts = {}): Promise<string> => {
  if (cmd === '/usr/bin/sw_vers') return exec(cmd, args);
  const line = `fake: ${path.basename(cmd)} ${args.join(' ')}`;
  onLine(line);
  if (fakeFail && line.includes(fakeFail)) {
    fakeFail = null; // once: Try again goes on
    throw new Error(`${line}: failed (HELMSTUDIO_FAKE_FAIL)`);
  }
  await new Promise<void>((r, j) => {
    const t = setTimeout(r, 800);
    signal?.addEventListener('abort', () => (clearTimeout(t), j(new Error('cancelled'))));
  });
  return '';
};
const run: Exec = fake ? fakeExec : exec;
const runners: Pick<Runners, 'start' | 'stop' | 'restart' | 'waitReady' | 'healthy' | 'state' | 'issues' | 'restartOne' | 'note' | 'logOf'> = fake
  ? {
      start: async () => {},
      stop: async () => {},
      restart: async () => {},
      waitReady: async () => {},
      healthy: async () => true,
      state: () => Object.fromEntries(cfg.runners.map((r): [string, RunnerState] => [r.env, 'run'])),
      issues: {},
      restartOne() {},
      note() {},
      logOf: (env: string) => path.join(p.logs, `runner-${env}.log`),
    }
  : new Runners({ p, cfg, settings, onChange: () => (refresh(), runnerIssues()) });
// plan 62 Tokens 5.4 (one sign-in): the first open's account, in memory only until the app signed in with it
let account: { email: string; password: string } | null = null;
const stack = stackSteps({ p, cfg, settings, runners, onAccount: (a) => (account = a) });

// plan 62 HubSystem S12: our windows follow the studio's theme (the studio page tells it over its bridge); before the
// studio has said one (the first open), macOS's light or dark. [s1, the window's background] per theme
const THEMES: Record<string, string> = { forest: '#16201b', ocean: '#131d2e', aubergine: '#1f1826', espresso: '#211914', oxblood: '#221517', indigo: '#161832', parchment: '#fbf7ef' };
const windowBg = () => THEMES[settings.theme || ''] || (nativeTheme.shouldUseDarkColors ? THEMES.forest : THEMES.parchment);
// a page of ours (ui/*.html) with the theme in its address (ui/theme.ts reads it)
const loadPage = (w: BrowserWindow, file: string) => w.loadFile(path.join(__dirname, 'ui', file), settings.theme ? { query: { theme: settings.theme } } : undefined);

let phase = 'starting'; // starting | failed | ready | restarting | stopping
type Dot = 'ok' | 'wait' | 'bad';
let status: { dot: Dot; text: string; sub: string } = { dot: 'wait', text: 'Starting…', sub: '' };
type Mode = ReturnType<typeof openMode> | 'restart' | 'resize';
let mode: Mode | null = null;
let runner: StepRunner | null = null;
let setupWin: BrowserWindow | null = null;
let studioWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let trayMenu: Menu | null = null;
let quitting = false;
// the error states (board Desktop.dc.html "Error states", 2a–2h)
const outage = new rules.Outage(); // 2a: the stack check's misses and notifications
let stackUp = true; // the last check
let lowDisk = ''; // 2e: "Only 4 GB free" while under 10 GB (checked every 10 minutes)
let studioIssue: Issue | null = null; // 2a {kind: 'down', at, rows} | 2g {kind: 'load', code, url, crashed}: the studio window's page
let studioPage = false; // the studio window shows our page (setup.html: 2a, 2g, a restart's start list), not the studio
let issueWin: BrowserWindow | null = null; // 2b: a runner that keeps stopping or didn't start
let runnerIssue: RunnerIssue | null = null; // {kind: 'runner', env, what, cause, lines, busy}
let note: Notification | null = null; // 2a's notification (kept, else it is collected before a click)
const quitSignal = new AbortController(); // Quit stops 2b's venv set up again
// the update (board frames 8–9): state checking | none | checkfail | available | download | verify | ready | installing
// | dlfail | sumfail | installfail; release: the newest one found
let upd: Upd = { state: 'none', release: null, got: 0, error: null };
let updWin: BrowserWindow | null = null;
let updAbort: AbortController | null = null;
const shownUpdates = new Set(); // versions the check at start already showed
const version = app.getVersion();
// the bundle to replace: only the built app (make run is Electron from node_modules)
const bundle = res === process.resourcesPath ? path.resolve(process.execPath, '..', '..', '..') : null;

if (!app.requestSingleInstanceLock()) app.exit(0);

// an error no code path caught goes to the log, never to a dialog over the user's screen
const logError = (e: unknown) => {
  try {
    fs.mkdirSync(p.logs, { recursive: true });
    fs.appendFileSync(logFile, `${new Date().toISOString()} uncaught: ${(e as Error)?.stack || e}\n`);
  } catch {}
};
process.on('uncaughtException', logError);
process.on('unhandledRejection', logError);

// ---------- status and the menu-bar item

const COLORS: Record<Dot | 'upd', [number, number, number]> = { ok: [0x3f, 0xd2, 0x6b], wait: [0xf2, 0xc1, 0x4e], bad: [0xff, 0x8a, 0x80], upd: [0x4a, 0xa8, 0xff] };

// logo A as a template image: macOS tints it to the menu bar (white over a dark wallpaper even in light mode), as it
// does every other icon there. A template has no colour, so the status dot is the title beside it, in ANSI colour
const trayIcon = () => {
  const i = nativeImage.createFromPath(path.join(__dirname, '..', 'assets', 'trayTemplate.png'));
  i.setTemplateImage(true);
  return i;
};
const DOT_TITLE = { ok: '\x1b[32m⦁\x1b[0m', wait: '\x1b[33m⦁\x1b[0m', bad: '\x1b[31m⦁\x1b[0m' }; // ⦁: a 5 px dot in the menu bar font (• is 3, ● 11)
// an update waits: a small blue dot raised at the top right of the icon (˙ sits at cap height), before the status dot
const UPD_TITLE = '\x1b[34m˙\x1b[0m';
const updWaits = () => upd.release && !['none', 'checking', 'checkfail'].includes(upd.state);

function dotImage(dot: Dot | 'upd') {
  const s = 16;
  const buf = Buffer.alloc(s * s * 4);
  const [r, g, b] = COLORS[dot];
  for (let i = 0; i < s * s; i++) if (Math.hypot((i % s) - 7.5, Math.floor(i / s) - 7.5) <= 6) buf.set([b, g, r, 255], i * 4);
  return nativeImage.createFromBitmap(buf, { width: s, height: s, scaleFactor: 2 });
}

function setStatus(dot: Dot, text: string, sub = '') {
  status = { dot, text, sub };
  if (!tray) return;
  tray.setTitle((updWaits() ? UPD_TITLE : '') + DOT_TITLE[dot]);
  const login = app.getLoginItemSettings().openAtLogin;
  tray.setContextMenu(
    (trayMenu = Menu.buildFromTemplate(<MenuItemConstructorOptions[]>[
      { label: text, icon: dotImage(dot), enabled: false },
      ...(sub ? [{ label: sub, enabled: false }] : []),
      { type: 'separator' },
      ...(updWaits()
        ? [
            {
              label: upd.state === 'download' ? `Updating… ${Math.floor((100 * upd.got) / (upd.release!.dmg.size || 1))}%` : upd.state === 'verify' || upd.state === 'installing' ? 'Updating…' : `Update to ${upd.release!.version}`,
              icon: dotImage('upd'),
              click: showUpdate,
            },
            { type: 'separator' },
          ]
        : []),
      { label: 'Open', click: showApp },
      { label: 'Restart stack', enabled: phase === 'ready', click: restartStack },
      { label: 'Restart runners', enabled: phase === 'ready', click: restartRunners },
      { label: 'Settings…', click: showSettings },
      { label: 'Open logs', click: () => (fs.mkdirSync(p.logs, { recursive: true }), shell.openPath(p.logs)) },
      { type: 'separator' },
      {
        label: 'Keep running',
        type: 'checkbox',
        checked: settings.keepRunning,
        click: (i) => ((settings.keepRunning = i.checked), settings.save()),
      },
      {
        label: 'Open at login',
        type: 'checkbox',
        checked: login,
        click: (i) => (app.setLoginItemSettings({ openAtLogin: i.checked }), setStatus(status.dot, status.text, status.sub)),
      },
      { type: 'separator' },
      { label: 'Check for updates…', click: () => checkUpdates(true) },
      { label: 'Quit', click: () => askQuit('menu') },
    ])),
  );
}

// 2h: while ready, the tray in the web status tile's words: Studio down, Runner down (restarting in n s, keeps
// stopping, didn't start), else Ready with a low disk or an unplugged models drive as its sub line
function refresh() {
  if (phase !== 'ready') return;
  const st = runners.state();
  const [env, s] = cfg.runners.map((r): [string, RunnerState] => [r.env, st[r.env]]).find(([, x]) => x !== 'run') || [];
  if (!stackUp) return setStatus('bad', 'Studio down', 'The studio isn’t answering');
  if (typeof s === 'object' && 'wait' in s) return setStatus('wait', 'Runner down', `${env} runner restarting in ${Math.max(1, Math.ceil(s.wait / 1000))} s`);
  if (s) return setStatus('bad', 'Runner down', (typeof s === 'object' && { keeps: `The ${env} runner keeps stopping`, nostart: `The ${env} runner didn’t start` }[s.kind]) || `The ${env} runner stopped`);
  const drive = rules.missingVolume(settings.modelsDir, fs.existsSync);
  setStatus('ok', 'Ready', lowDisk || (drive ? `Models folder on ${drive} not connected` : ''));
}

const probe = (url: string) => fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' }).then((r) => r.status, () => null);
const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5);

// 2a: every 20 s (5 s after a miss): Kong and the web page (/), and studio through Kong (its one keyless path: 401
// is an answer, Kong's 502 or 503 is not). 3 misses in a row: the studio window's page says what is down, and one
// notification per outage. Back: the studio again by itself
let checking = false;
async function check() {
  if (phase !== 'ready' || fake || checking) return;
  checking = true;
  try {
    const base = rules.httpUrl(cfg);
    const [web, api] = (await Promise.all([probe(`${base}/`), probe(`${base}/v1/studio/plugin/takes`)])).map(rules.answers);
    stackUp = web && api;
    const o = outage.record(stackUp, Date.now());
    if (stackUp && studioIssue) reloadStudio();
    if (o.down) {
      const live = Object.values(runners.state()).filter((x) => x === 'run').length;
      const vm = await stack.vmUp();
      const row = (title: string, ok: boolean, yes: string, no: string) => ({ title, ok, state: ok ? yes : no });
      showPage({
        kind: 'down',
        at: hhmm(outage.since!),
        rows: [
          row('VM', vm, 'running', 'stopped'),
          row('Studio', api, 'answering', 'not answering'),
          row('Web and Kong', web, 'answering', 'not answering'),
          { title: 'Runners', ok: live === cfg.runners.length, state: `${live} of ${cfg.runners.length}` },
        ],
      });
      if (o.notify && Notification.isSupported()) {
        note = new Notification({ title: 'helmstudio', body: 'Stopped answering' });
        note.on('click', showApp);
        note.show();
      }
    }
    refresh();
  } finally {
    checking = false;
  }
}

async function checkLoop() {
  await check().catch(logError);
  setTimeout(checkLoop, studioIssue ? 5000 : outage.every);
}

// 2e's sub line, every 10 minutes
function checkDisk() {
  const d = stack.freeDisk();
  lowDisk = d && d.free < 10 ? `Only ${Math.floor(d.free)} GB free` : '';
  refresh();
}

// ---------- windows

function setupWindow() {
  if (setupWin && !setupWin.isDestroyed()) return setupWin;
  const [width, height] = SIZES[mode!] || FIRST;
  setupWin = new BrowserWindow({
    width,
    height,
    resizable: false,
    fullscreenable: false,
    title: 'helmstudio',
    backgroundColor: windowBg(),
    show: false,
    webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  setupWin.webContents.on('will-navigate', (e) => e.preventDefault());
  setupWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  setupWin.on('close', (e) => {
    if (!quitting && phase !== 'ready') (e.preventDefault(), hideAll());
  });
  setupWin.once('ready-to-show', () => reveal(setupWin!));
  loadPage(setupWin, 'setup.html');
  return setupWin;
}

const openExternal = (url: string) => /^https?:\/\//.test(url) && shell.openExternal(url);

function studioWindow() {
  if (studioWin && !studioWin.isDestroyed()) return studioWin;
  studioWin = new BrowserWindow({
    width: 1440,
    height: 900,
    ...settings.bounds,
    minWidth: 960,
    minHeight: 600,
    title: 'helmstudio',
    backgroundColor: '#0e1512',
    show: false,
    // the page is the web app as is: no Node, its own persistent session; the preload only passes the spelling of a
    // right-clicked word to the page's own menu (alpha.5 item 17)
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: 'persist:studio',
      preload: path.join(__dirname, 'ui', 'studio-preload.js'),
    },
  });
  const wc = studioWin.webContents;
  // a right-click in a text field: the word under it and up to three suggestions, for the page's menu (it draws its
  // own; Electron shows none)
  wc.on('context-menu', (_e, p) => {
    if (p.isEditable) wc.send('spelling', spellingOf(p));
  });
  wc.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== studioOrigin()) (e.preventDefault(), openExternal(url));
  });
  // 2g: the studio page failed to load (not a load we replaced: -3), crashed or hangs for 10 s; while the stack is down
  // (3 misses) 2a's page shows instead
  const failed = (_e: unknown, code: number, desc: string, url: string, main: boolean) => main && code !== -3 && !studioPage && loadFailed({ code: desc || `${code}`, url: url || cfg.studioUrl });
  wc.on('did-fail-load', failed);
  wc.on('did-fail-provisional-load', failed);
  let hang: NodeJS.Timeout | undefined;
  let hung = false;
  wc.on('unresponsive', () => (clearTimeout(hang), (hang = setTimeout(() => ((hung = true), wc.forcefullyCrashRenderer()), 10000))));
  wc.on('responsive', () => clearTimeout(hang));
  wc.on('render-process-gone', (_e, d) => {
    clearTimeout(hang);
    if (d.reason !== 'clean-exit' && !quitting) loadFailed({ code: hung ? 'unresponsive' : d.reason, url: cfg.studioUrl, crashed: true });
    hung = false;
  });
  wc.setWindowOpenHandler(({ url }) => (openExternal(url), { action: 'deny' })); // target=_blank: the default browser
  // downloads: with no save path set, Electron asks with the standard save dialog
  let t: NodeJS.Timeout | undefined;
  const keep = () => {
    clearTimeout(t);
    t = setTimeout(() => !studioWin!.isDestroyed() && ((settings.bounds = studioWin!.getNormalBounds()), settings.save()), 500);
  };
  studioWin.on('resize', keep);
  studioWin.on('move', keep);
  studioWin.on('close', (e) => {
    if (!quitting) (e.preventDefault(), hideAll());
  });
  studioWin.once('ready-to-show', () => reveal(studioWin!));
  studioPage = !!studioIssue; // the stack went down before this window opened: 2a's page first
  if (studioPage) loadPage(studioWin, 'setup.html');
  else studioWin.loadURL(cfg.studioUrl);
  return studioWin;
}

const pageSnap = (): PageSnap => ({ ...(snapshot() || {}), issue: studioIssue });

// the studio window's own page (2a, 2g, or with no issue a restart's start list); a window not opened yet shows it
// when it opens. It never pops up by itself: the notification and the menu bar's Open show it
function showPage(issue: Issue | null) {
  studioIssue = issue;
  if (!studioWin || studioWin.isDestroyed()) return;
  if (!studioPage) {
    studioPage = true;
    loadPage(studioWin, 'setup.html');
  } else studioWin.webContents.send('update', pageSnap());
}

function loadFailed(issue: { code: string; url: string; crashed?: boolean }) {
  fs.mkdirSync(p.logs, { recursive: true });
  fs.appendFileSync(logFile, `${new Date().toISOString()} studio page: ${issue.code} ${issue.url}\n`);
  if (outage.misses < 3) showPage({ kind: 'load', ...issue });
}

function reloadStudio() {
  studioIssue = null;
  studioPage = false;
  if (studioWin && !studioWin.isDestroyed()) studioWin.loadURL(cfg.studioUrl);
}

// 2b: a runner given up opens its window once (while ready; at start the step's failure says it)
function runnerIssues() {
  if (phase !== 'ready') return;
  for (const [env, i] of Object.entries(runners.issues)) {
    if (i.shown) continue;
    i.shown = true;
    showRunnerIssue({ kind: 'runner', env, what: i.kind, cause: i.cause, lines: i.lines, busy: false });
  }
}

function showRunnerIssue(issue: RunnerIssue) {
  runnerIssue = issue;
  if (issueWin && !issueWin.isDestroyed()) return (issueWin.webContents.send('update', { issue }), reveal(issueWin));
  issueWin = new BrowserWindow({
    width: 460,
    height: 330,
    resizable: false,
    fullscreenable: false,
    minimizable: false,
    title: 'helmstudio',
    backgroundColor: windowBg(),
    show: false,
    webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  issueWin.webContents.on('will-navigate', (e) => e.preventDefault());
  issueWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  issueWin.once('ready-to-show', () => reveal(issueWin!));
  issueWin.on('closed', () => ((issueWin = null), (runnerIssue = null))); // closing leaves it stopped
  loadPage(issueWin, 'setup.html');
}

// 2b's Restart runner: the count reset and the runner started now; one that didn't start has its venv set up again
// first (uv sync, in the runner's log)
async function restartRunner() {
  const i = runnerIssue;
  if (!i || i.busy) return;
  const r = cfg.runners.find((x) => x.env === i.env)!;
  if (i.what === 'nostart') {
    showRunnerIssue({ ...i, busy: true });
    try {
      await stack.setupVenv(r.venv, (cmd, args, o) => run(cmd, args, { ...o, signal: quitSignal.signal, onLine: (l) => runners.note(i.env, l) }));
    } catch (err) {
      const e = err as TitledError;
      if (quitting) return;
      runners.note(i.env, `setup failed: ${e.message}`);
      return showRunnerIssue({ ...i, busy: false, cause: `Setting it up again failed: ${e.message}`, lines: tailOf(runners.logOf(i.env), 4) });
    }
  }
  if (quitting) return; // Quit while it was set up: nothing starts after the stop
  issueWin?.close();
  runners.restartOne(i.env);
}

// the Dock icon only while a window is shown: macOS 27.2 draws no menu-bar menu of an app with a Dock icon (a
// "regular" app) over another app's full-screen Space (github.com/openai/codex/issues/59930), so the last window
// closed (Ready's setup window, Settings, an update or runner window) hides it again, as hideAll does
const shown = new Set<BrowserWindow>();

// HELMSTUDIO_HIDE=1 (test runs): windows are never shown, so a driven run stays off the screen
function reveal(w: BrowserWindow) {
  if (process.env.HELMSTUDIO_HIDE === '1' || w.isDestroyed()) return;
  shown.add(w);
  app.dock?.show();
  w.show();
  w.focus();
}

function hideAll() {
  for (const w of BrowserWindow.getAllWindows()) w.hide();
  shown.clear();
  app.dock?.hide();
}

function showApp() {
  reveal(phase === 'ready' || phase === 'restarting' ? studioWindow() : setupWindow());
}

// ---------- the steps

function send() {
  if (setupWin && !setupWin.isDestroyed()) setupWin.webContents.send('update', snapshot());
  if (studioPage && !studioIssue && studioWin && !studioWin.isDestroyed()) studioWin.webContents.send('update', pageSnap());
}

// the setup window's size for the start list, the first open, a failure, or a check that asks (2c, 2d, 2e)
const SIZES: Record<string, [number, number]> = { start: [420, 340], restart: [420, 340], resize: [420, 340], update: [460, 420] };
const FIRST: [number, number] = [600, 500]; // the first open, and a failed step
const ASKS = new Set(['port', 'drive', 'disk']);
function fit(snap: Snapshot) {
  if (!setupWin || setupWin.isDestroyed() || mode === 'first') return;
  const [w, h] = snap.error ? FIRST : snap.ask && ASKS.has(snap.ask.kind) ? [460, 300] : SIZES[mode!];
  const [cw, ch] = setupWin.getSize();
  if (cw !== w || ch !== h) setupWin.setSize(w, h);
}
const snapshot = (): Snap | null => runner && { mode: mode!, version, ...runner.snapshot() };

// again: 'restart' (2a's Restart, the menu's Restart stack) or 'resize' (Settings' Restart now), a new start list
// over a running app
async function startUp(again?: 'restart' | 'resize') {
  if (!runner || again) {
    mode = again || openMode(settings, version);
    runner = new StepRunner({
      steps: { first: stack.first, update: stack.update, start: stack.every, restart: stack.restart, resize: stack.resize }[mode],
      stateFile: mode === 'first' ? p.state : null,
      logFile,
      exec: run,
      pipe: fake ? (a: Cmd, b: Cmd, o?: PipeOpts) => fakeExec(a.cmd, [...a.args, '|', b.cmd, ...b.args], o).then(() => {}) : pipe,
    });
    runner.on('update', (snap: Snapshot) => {
      const cur = snap.steps.find((s) => s.status === 'run' || s.status === 'ask');
      if (phase === 'starting') setStatus('wait', 'Starting…', cur ? [cur.title, cur.detail].filter(Boolean).join(' · ') : '');
      fit(snap);
      send();
    });
  }
  phase = 'starting';
  setStatus('wait', 'Starting…');
  // a restart over the open studio window shows its start list there (2a: the rows turn to the start list)
  if (!(studioPage && !studioIssue && studioWin?.isVisible())) setupWindow();
  const result = await runner!.run();
  if (result === 'done') {
    await signIn();
    if (!settings.installed || settings.version !== version) Object.assign(settings, { installed: true, version }).save();
    try {
      cc.keepUrl(ccCtx().home, ccCtx().helm, cfg.studioUrl); // a port picked meanwhile (2c)
    } catch (e) {
      logError(e);
    }
    phase = 'ready';
    stackUp = true;
    startForward();
    outage.record(true, Date.now());
    checkDisk();
    const visible = setupWin?.isVisible();
    setupWin?.destroy();
    setupWin = null;
    if (studioPage) reloadStudio(); // a restart over the studio window: the studio again
    if (visible) {
      const had = studioWin && !studioWin.isDestroyed();
      const w = studioWindow(); // a new one shows itself when ready
      if (had) reveal(w);
    }
  } else if (result === 'failed') {
    phase = 'failed';
    setStatus('bad', 'Something is down', runner!.error?.title);
  }
}

// plan 62 Tokens 5.4: the first open's account signs in for the user (POST /auth/signin through Kong with the web's
// key, as the sign-in page does), its session cookies set in the studio window's session before the studio loads; then
// the account is forgotten. A failure leaves the sign-in page, as before
async function signIn() {
  const a = account;
  account = null;
  if (!a || fake) return;
  try {
    const key = fs.readFileSync(path.join(p.stack, 'deploy', cfg.composeEnv.HELM_SECRETS, 'web_api_key'), 'utf8').trim();
    const r = await fetch(`${rules.httpUrl(cfg)}/auth/signin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key },
      body: JSON.stringify(a),
      signal: AbortSignal.timeout(15000),
    });
    if (r.status !== 200) throw new Error(`answered ${r.status}`);
    const s = (await r.json()) as { access_token?: unknown; refresh_token?: unknown };
    const expirationDate = Math.floor(Date.now() / 1000) + 30 * 24 * 3600; // the web's cookies: 30 days
    const jar = session.fromPartition('persist:studio').cookies;
    for (const [name, value] of [['helm_at', s.access_token], ['helm_rt', s.refresh_token]])
      if (typeof value === 'string') await jar.set({ url: cfg.studioUrl, name: name as string, value, path: '/', httpOnly: true, secure: true, sameSite: 'lax', expirationDate });
  } catch (e) {
    fs.mkdirSync(p.logs, { recursive: true });
    fs.appendFileSync(logFile, `${new Date().toISOString()} sign-in after the first open: ${(e as Error).message}\n`); // never the account
  }
}

// a menu item's click passes the item: only restartWith takes the mode
function restartStack() {
  return restartWith('restart');
}

async function restartWith(again: 'restart' | 'resize') {
  if (phase !== 'ready') return;
  issueWin?.close();
  if (studioWin && !studioWin.isDestroyed() && studioWin.isVisible()) showPage(null);
  else studioIssue = null;
  startUp(again);
}

// ---------- settings (board Desktop.dc.html frame 12): the VM's size; Claude Code (RedesignPipelinesEntry P13)

let setWin: BrowserWindow | null = null;
function showSettings() {
  if (setWin && !setWin.isDestroyed()) return reveal(setWin);
  if (ccState?.state !== 'busy') ccState = null; // the row's state read again at each open
  setWin = new BrowserWindow({
    width: 420,
    height: 470,
    resizable: false,
    fullscreenable: false,
    minimizable: false,
    title: 'Settings',
    backgroundColor: windowBg(),
    show: false,
    webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  setWin.webContents.on('will-navigate', (e) => e.preventDefault());
  setWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  setWin.once('ready-to-show', () => reveal(setWin!));
  loadPage(setWin, 'settings.html');
}

// Save: checked and kept; then asked (Restart now stops the stack and the VM and starts them with the new size; Later
// keeps it for the VM's next start). Not ready yet (starting, a failed step): kept for the next start, not asked
async function saveVm(e: IpcMainInvokeEvent, vm: Record<string, unknown> | null) {
  if (!setWin || setWin.isDestroyed() || e.sender !== setWin.webContents) return { error: 'Not from the settings window.' };
  const error = stack.saveVm(vm);
  if (error) return { error };
  if (phase !== 'ready') return { later: true };
  const { response } = await dialog.showMessageBox(setWin, {
    message: 'Restart the VM now?',
    detail: 'Running jobs stop.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return { later: true };
  setWin.close();
  restartWith('resize');
  return { restart: true };
}

// Connect Claude Code (plan 63 phase H, src/claude.ts): the row's state, kept while a Connect runs or after it failed;
// else read again at each Settings open
const ccCtx = (): cc.Ctx => ({
  home: app.getPath('home'),
  helm: path.join(res, 'bin', 'helm'),
  url: cfg.studioUrl,
  httpUrl: rules.httpUrl(cfg),
  secrets: path.join(p.stack, 'deploy', cfg.composeEnv.HELM_SECRETS),
  run,
});
let ccState: cc.CcState | null = null;
const ccNow = (): cc.CcState => ccState || { state: cc.connected(ccCtx().home, ccCtx().helm) ? 'on' : 'off' };
function setCc(next: cc.CcState | null) {
  ccState = next && ['busy', 'failed', 'none'].includes(next.state) ? next : null;
  if (setWin && !setWin.isDestroyed()) setWin.webContents.send('cc', ccNow());
}

async function ccAct(e: IpcMainInvokeEvent, action: unknown) {
  if (!setWin || setWin.isDestroyed() || e.sender !== setWin.webContents || ccState?.state === 'busy') return;
  if (action === 'get') return void openExternal('https://claude.com/claude-code');
  if (action === 'disconnect') return setCc(await cc.disconnect(ccCtx()));
  if (action !== 'connect') return;
  setCc({ state: 'busy' });
  const jar = session.fromPartition('persist:studio').cookies;
  const r = await cc
    .connect({
      ...ccCtx(),
      ready: phase === 'ready' && !fake,
      tokens: async () => {
        const [at, rt] = await Promise.all(['helm_at', 'helm_rt'].map(async (name) => (await jar.get({ url: cfg.studioUrl, name }))[0]?.value));
        return at && rt ? { access: at, refresh: rt } : null;
      },
      reload: () =>
        new Promise<void>((done) => {
          if (!studioWin || studioWin.isDestroyed() || studioPage) return done();
          const t = setTimeout(done, 15000);
          studioWin.webContents.once('did-finish-load', () => (clearTimeout(t), done()));
          studioWin.webContents.reload();
        }),
      replace: async () =>
        (await dialog.showMessageBox(setWin!, { message: 'Replace helmstudio server?', buttons: ['Replace', 'Cancel'], defaultId: 0, cancelId: 1 })).response === 0,
    })
    .catch((err: Error) => (logError(err), { state: 'failed', reason: 'Couldn’t add server' }) as cc.CcState);
  setCc(r);
}

async function restartRunners() {
  issueWin?.close(); // the stop counts start again
  phase = 'restarting'; // check() waits: the runners' exits and spawns would flip the dot to down, then to Ready early
  setStatus('wait', 'Starting…', 'Runners');
  await runners.restart();
  await runners.waitReady().catch(() => {});
  if (phase !== 'restarting') return; // Quit meanwhile
  phase = 'ready';
  refresh();
  runnerIssues(); // one given up meanwhile
  check();
}

// 2f: the runs going (the caller's queued and running ones, and everyone else's queued), asked of studio with the
// studio window's sign-in; 0 when it cannot tell (the stack down, signed out)
async function runsGoing() {
  if (fake || phase !== 'ready') return 0;
  const ask = session
    .fromPartition('persist:studio')
    .fetch(`${cfg.studioUrl}/api/v1/studio/queue`, { credentials: 'include' })
    .then((r) => (r.ok ? r.json() : null));
  const q: { runs?: unknown[]; hosts?: { others_queued?: number }[] } | null = await Promise.race([ask, new Promise<null>((r) => setTimeout(() => r(null), 3000))]).catch(() => null);
  return (q?.runs?.length || 0) + (q?.hosts || []).reduce((n, h) => n + (h.others_queued || 0), 0);
}

// 2f: via menu (the menu bar's Quit, 2a's Quit) or cmdq (⌘Q, the Dock's Quit); Keep running is the default (Return)
let askingQuit = false;
async function askQuit(via: 'menu' | 'cmdq') {
  if (phase === 'stopping' || askingQuit) return;
  if (via === 'cmdq' && settings.keepRunning) return hideAll();
  askingQuit = true;
  try {
    const runs = await runsGoing();
    if (rules.quitAsks({ via, keepRunning: settings.keepRunning, runs })) {
      const { response } = await dialog.showMessageBox({
        message: `${runs} ${runs === 1 ? 'run is' : 'runs are'} going. Quit and stop them?`,
        detail: 'Runs show as failed',
        buttons: ['Keep running', 'Quit'],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return;
    }
  } finally {
    askingQuit = false;
  }
  quitEntirely();
}

// Plan 83: the link address's ports forwarded to the VM's (Lima's) 127.0.0.1 ones; closed, then opened again for the
// current link (none: off). A listen error is logged; an address that is not this Mac's is returned
let linkFwd: Forwarder | null = null;
async function startForward(): Promise<string | null> {
  linkFwd?.close();
  linkFwd = null;
  if (!settings.link) return null;
  try {
    linkFwd = await forward(await listenAddress(settings.link), LINK_PORTS, logError);
  } catch (err) {
    logError(err);
    return (err as Error).message;
  }
  return null;
}

// then: what runs after the stack stopped, before the app exits (the update's swap)
async function quitEntirely(then = () => {}) {
  if (phase === 'stopping') return;
  linkFwd?.close();
  updAbort?.abort();
  phase = 'stopping';
  quitting = true;
  quitSignal.abort();
  setStatus('wait', 'Stopping…');
  runner?.cancel();
  const log = (l: string) => runner?.log(l);
  await stack.stopAll((cmd, args, o) => run(cmd, args, { ...o, onLine: log }));
  then();
  tray?.destroy();
  app.exit(0);
}

// ---------- updates (board frames 8–9): check, download on Install, SHA256 check, swap on Restart

function setUpd(next: Partial<Upd>) {
  upd = { ...upd, ...next };
  setStatus(status.dot, status.text, status.sub); // the menu's update item and the blue dot
  if (updWin && !updWin.isDestroyed()) updWin.webContents.send('upd', updSnap());
}
const updSnap = () => ({ ...upd, current: version });

// manual: opens the window and shows the outcome; the check at start and every 24 h is quiet unless it finds one
async function checkUpdates(manual = false) {
  if (['download', 'verify', 'installing'].includes(upd.state)) return manual && showUpdate();
  if (manual) (setUpd({ state: 'checking' }), showUpdate());
  try {
    const release = await updates.check(version);
    if (upd.state === 'ready' && release?.version === upd.release?.version) return; // downloaded already
    setUpd({ state: release ? 'available' : 'none', release, got: 0, error: null });
    if (release && !manual && !shownUpdates.has(release.version)) (shownUpdates.add(release.version), showUpdate());
  } catch (e) {
    fs.mkdirSync(p.logs, { recursive: true });
    fs.appendFileSync(logFile, `${new Date().toISOString()} update check: ${(e as Error).message}\n`);
    if (manual) setUpd({ state: 'checkfail' });
  }
}

function showUpdate() {
  if (!updWin || updWin.isDestroyed()) {
    updWin = new BrowserWindow({
      width: 420,
      height: 320,
      resizable: false,
      fullscreenable: false,
      minimizable: false,
      title: 'helmstudio',
      backgroundColor: windowBg(),
      show: false,
      webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    updWin.webContents.on('will-navigate', (e) => e.preventDefault());
    updWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    updWin.once('ready-to-show', () => reveal(updWin!));
    loadPage(updWin, 'update.html');
  } else reveal(updWin);
}

const dmgFile = () => path.join(p.home, 'updates', upd.release!.dmg.name);

// Install: download (Cancel stops it and deletes the part), then the SHA256 against the release's SHA256SUMS
async function downloadUpdate() {
  const why = updates.installProblem(bundle);
  if (why) return setUpd({ state: 'installfail', error: why });
  const release = upd.release!;
  const file = dmgFile();
  fs.rmSync(path.dirname(file), { recursive: true, force: true }); // an earlier download
  fs.mkdirSync(path.dirname(file), { recursive: true });
  updAbort = new AbortController();
  const signal = updAbort.signal;
  setUpd({ state: 'download', got: 0, error: null });
  let last = 0;
  try {
    await updates.download(release.dmg.url, file, {
      signal,
      onBytes: (n: number) => {
        upd.got += n;
        if (Date.now() - last > 250) ((last = Date.now()), setUpd({}));
      },
    });
  } catch (e) {
    fs.appendFileSync(logFile, `${new Date().toISOString()} update download: ${(e as Error).message}\n`);
    return setUpd({ state: signal.aborted ? 'available' : 'dlfail', got: 0 });
  }
  setUpd({ state: 'verify' });
  try {
    const want = updates.sumFor(await (await fetch(release.sums, { headers: { 'User-Agent': 'helmstudio-app' }, signal })).text(), release.dmg.name);
    const got = await updates.sha256(file);
    if (signal.aborted) throw new Error('cancelled');
    if (want !== got) {
      fs.rmSync(file, { force: true });
      fs.appendFileSync(logFile, `${new Date().toISOString()} update check: ${release.dmg.name} is ${got}, SHA256SUMS says ${want}\n`);
      return setUpd({ state: 'sumfail' });
    }
  } catch (e) {
    fs.rmSync(file, { force: true });
    return setUpd({ state: signal.aborted ? 'available' : 'dlfail', got: 0 });
  }
  setUpd({ state: 'ready' });
}

// Restart: stop it all the way Quit does, then the detached script swaps the bundle and opens it again
function installUpdate() {
  const why = updates.installProblem(bundle);
  if (why) return setUpd({ state: 'installfail', error: why });
  setUpd({ state: 'installing' });
  const dmg = dmgFile();
  quitEntirely(() => updates.install({ dmg, bundle: bundle!, logFile: path.join(p.logs, 'update.log') }));
}

ipcMain.handle('vm-hello', () => stack.vmState());
ipcMain.handle('vm-save', saveVm);
ipcMain.handle('cc-hello', () => ccNow());
ipcMain.handle('cc', ccAct);
ipcMain.handle('upd-hello', () => updSnap());
ipcMain.on('upd', (_e, action: string) => {
  if (action === 'install' && ['available', 'dlfail', 'sumfail'].includes(upd.state)) downloadUpdate();
  else if (action === 'cancel') updAbort?.abort();
  else if (action === 'restart' && upd.state === 'ready') installUpdate();
  else if (action === 'recheck') checkUpdates(true);
  else if (action === 'notes' && upd.release) openExternal(upd.release.page);
  else if (action === 'close') updWin?.close();
});

// ---------- the app

// a page asks for its state: the studio window's page (2a, 2g, a restart), 2b's window, else the setup window's steps
ipcMain.handle('hello', (e) => {
  if (studioWin && !studioWin.isDestroyed() && e.sender === studioWin.webContents) return pageSnap();
  if (issueWin && !issueWin.isDestroyed() && e.sender === issueWin.webContents) return { issue: runnerIssue };
  return snapshot();
});
// the error states' buttons, only from our own pages (file:), never from the studio's web page
ipcMain.on('act', (e, name: string) => {
  if (!e.senderFrame?.url.startsWith('file:') || quitting) return;
  const logs = () => fs.mkdirSync(p.logs, { recursive: true });
  (<Record<string, () => unknown>>{
    restart: restartStack,
    quit: () => askQuit('menu'),
    reload: reloadStudio,
    'restart-runner': restartRunner,
    'log-folder': () => (logs(), fs.appendFileSync(logFile, ''), shell.showItemInFolder(logFile)),
    'runner-log': () => runnerIssue && (logs(), fs.appendFileSync(runners.logOf(runnerIssue.env), ''), shell.openPath(runners.logOf(runnerIssue!.env))),
    'open-storage': () => shell.openExternal('x-apple.systempreferences:com.apple.settings.Storage'),
  })[name]?.();
});
// the studio page's spelling items: only from the studio window, only a word
const fromStudio = (e: IpcMainEvent, word: unknown): word is string => !!studioWin && !studioWin.isDestroyed() && e.sender === studioWin.webContents && isWord(word);
// the studio's theme (plan 62 S12), only from the studio window, only a known one: kept, and our open windows follow
ipcMain.on('studio-theme', (e, theme: unknown) => {
  if (!studioWin || studioWin.isDestroyed() || e.sender !== studioWin.webContents) return;
  if (typeof theme !== 'string' || !(theme in THEMES) || settings.theme === theme) return;
  settings.theme = theme;
  settings.save();
  for (const w of [setupWin, setWin, updWin, issueWin]) if (w && !w.isDestroyed()) (w.webContents.send('theme', theme), w.setBackgroundColor(windowBg()));
  if (studioPage) studioWin.webContents.send('theme', theme);
});
ipcMain.on('replace-misspelling', (e, word: unknown) => fromStudio(e, word) && e.sender.replaceMisspelling(word));
ipcMain.on('add-to-dictionary', (e, word: unknown) => fromStudio(e, word) && e.sender.session.addWordToSpellCheckerDictionary(word));
ipcMain.on('answer', (e, kind: string, value: unknown) => e.senderFrame?.url.startsWith('file:') && runner?.answer(kind, value)); // our pages only
ipcMain.on('retry', () => phase === 'failed' && startUp());
ipcMain.on('show-log', () => (fs.mkdirSync(p.logs, { recursive: true }), fs.appendFileSync(logFile, ''), shell.openPath(logFile)));
ipcMain.handle('choose-folder', async (e, current: string | undefined) => {
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender)!, {
    defaultPath: current?.replace(/^~/, app.getPath('home')),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Choose',
  });
  return r.canceled ? null : r.filePaths[0];
});
// the studio page's model folders (plan 40 P5): its Browse… (a folder for a path field, written ~/…) and Show / Open in
// Finder (shown, never opened or run), only from the studio window, only a checked path that exists
const isStudio = (e: IpcMainInvokeEvent) => studioWin && !studioWin.isDestroyed() && e.sender === studioWin.webContents;
ipcMain.handle('studio-choose-folder', async (e, current: unknown) => {
  if (!isStudio(e)) return null;
  const home = app.getPath('home');
  const r = await dialog.showOpenDialog(studioWin!, {
    defaultPath: localPath(current, home) ?? undefined,
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: 'Choose',
  });
  return r.canceled ? null : tilde(r.filePaths[0], home);
});
// Plan 83: the Link chip's address (or null = off), from the studio page only: kept, then the stack restarts to use it
// (the cert gets the address, Kong and storage listen on it, studio reports it); Later keeps it for the next start
ipcMain.handle('studio-set-link', async (e, link: unknown) => {
  if (!isStudio(e)) return { error: 'Not from the studio.' };
  const error = stack.setLink(link);
  if (error) return { error };
  if (phase === 'ready') {
    const err = await startForward();
    if (err) return { error: err };
  }
  if (phase !== 'ready') return { later: true };
  const { response } = await dialog.showMessageBox(studioWin!, {
    message: 'Restart the stack now?',
    detail: 'Running jobs stop.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return { later: true };
  restartWith('restart');
  return { restart: true };
});
// ponytail: any existing local path the page names is shown; the host's folder list lives in studio, not here
// plan 85: the Mixer's Record asks macOS for the mic once (TCC), and Open goes to Privacy › Microphone; studio only
ipcMain.handle('studio-mic-access', async (e) => {
  if (!isStudio(e)) return 'unknown';
  const s = systemPreferences.getMediaAccessStatus('microphone');
  if (s !== 'not-determined') return s;
  return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied';
});
ipcMain.on('studio-mic-settings', (e) => {
  if (studioWin && !studioWin.isDestroyed() && e.sender === studioWin.webContents)
    shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
});
ipcMain.handle('studio-reveal', (e, p: unknown) => {
  const abs = isStudio(e) && localPath(p, app.getPath('home'));
  if (!abs || !fs.existsSync(abs)) return false;
  shell.showItemInFolder(abs);
  return true;
});

app.on('second-instance', showApp);
app.on('activate', showApp);
app.on('browser-window-created', (_, w) => w.once('closed', () => shown.delete(w) && !shown.size && app.dock?.hide()));
app.on('window-all-closed', () => {}); // the menu-bar item stays
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault(); // Cmd+Q, the Dock's Quit, Quit in the app menu
  askQuit('cmdq');
});

// the end-to-end run's hook (Playwright's _electron evaluates in this process): the menu-bar menu and the state
if (process.env.HELMSTUDIO_TEST === '1') (globalThis as Record<string, unknown>).helmTest = { menu: () => trayMenu, title: () => tray?.getTitle(), state: () => ({ phase, mode, status, upd: updSnap(), studioIssue, runnerIssue }) };

app.whenReady().then(() => {
  // row 34: the studio is https with the stack's own cert; its session trusts exactly that cert (rules.trustsCert)
  const certFile = path.join(p.stack, 'deploy', cfg.composeEnv.HELM_SECRETS, 'stack_tls_cert');
  // plan 85: the studio gets the mic (audio only), the clipboard and fullscreen; nothing else (rules.allowsPermission)
  const studio = session.fromPartition('persist:studio');
  studio.setPermissionRequestHandler((_wc, permission, done, d) =>
    done(rules.allowsPermission(permission, d.requestingUrl, cfg.studioUrl, (d as { mediaTypes?: string[] }).mediaTypes)));
  studio.setPermissionCheckHandler((_wc, permission, origin, d) =>
    rules.allowsPermission(permission, origin, cfg.studioUrl, permission === 'media' ? [(d as { mediaType?: string }).mediaType ?? 'unknown'] : undefined));
  studio.setCertificateVerifyProc((req, done) => {
    let ours: string | null = null;
    try {
      ours = fs.readFileSync(certFile, 'utf8');
    } catch {} // not made yet
    done(rules.trustsCert(req.hostname, req.certificate.data, ours, cfg.studioUrl) ? 0 : -3);
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: 'appMenu',
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { label: 'Settings…', accelerator: 'Cmd+,', click: showSettings },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
  // log out, restart, shut down: let the quit through (else before-quit cancels the Mac's log out), stop the runners
  powerMonitor.on('shutdown', () => ((quitting = true), runners.stop()));
  tray = new Tray(trayIcon());
  tray.setToolTip('helmstudio');
  setStatus('wait', 'Starting…');
  setTimeout(checkLoop, 20000);
  setInterval(checkDisk, 10 * 60 * 1000);
  // 2h: "mlx runner restarting in 8 s" counts down
  setInterval(() => Object.values(runners.state()).some((x) => typeof x === 'object' && 'wait' in x) && refresh(), 1000);
  startUp();
  setTimeout(checkUpdates, 5000);
  setInterval(checkUpdates, 24 * 3600 * 1000);
});
