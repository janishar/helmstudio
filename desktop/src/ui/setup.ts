// Renders the main process's step snapshot (plan 62 P10; RedesignPipelinesEntry P10, Tokens 5.4, RedesignAssistantGlobal
// G14–G15): the first open's rows, its two questions (models folder, then the one account), a failed step, the
// every-open start screen and an update's first open; and the error states (the studio stopped answering, a runner, a
// port, the models drive, low disk, the page didn't load). Text goes in with textContent only.
const LOGO = '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24"><path d="M8 16C8 12.4 10.4 10.6 13.3 10.6S18.4 12.6 18.4 16V21" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M8 7V21" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M5.3 1.6H10.7A.9.9 0 0 1 11.6 2.5V5L8 8.4L4.4 5V2.5A.9.9 0 0 1 5.3 1.6Z" fill="currentColor"/></svg>';
const TICK = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>';
const CROSS = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';

import type { AskData, Issue, PageSnap, RunnerIssue, Snap } from '../types';
import { followTheme } from './theme';

followTheme();
// the minutes a step usually takes on a first open, for "about N min left" (a guess, never a promise)
const MINS: Record<string, number> = { vm: 1, images: 4, runners: 3, start: 1 };

const root = document.getElementById('root')!;
let paneKey: string | null = null;
let typedEmail = ''; // kept across a re-ask

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function brand(title: string) {
  const b = el('div', 'brand');
  const logo = el('span', 'logo sm');
  logo.innerHTML = LOGO;
  b.append(logo, el('h2', 'd', title));
  return b;
}

// "Step 3 of 6 · about 6 min left"
function where(snap: Snap) {
  const cur = snap.steps.findIndex((s) => s.status !== 'done');
  if (cur < 0) return '';
  const left = snap.steps.slice(cur).reduce((n, s, i) => n + (MINS[s.id] || 0) * (i === 0 && s.progress != null ? 1 - s.progress : 1), 0);
  return `Step ${cur + 1} of ${snap.steps.length}${left >= 1 ? ` · about ${Math.round(left)} min left` : ''}`;
}

// one row per step: a tick, a ring (running), a cross (failed); the runners' size before they start (P10)
function steps(snap: Snap, cls = '') {
  const ol = el('ol', `steps ${cls}`);
  for (const s of snap.steps) {
    const li = el('li', `st ${s.status}`);
    if (['run', 'ask', 'fail'].includes(s.status)) li.setAttribute('aria-current', 'step');
    const dot = el('span', 'dot');
    if (s.status === 'done') dot.innerHTML = TICK;
    else if (s.status === 'fail') dot.innerHTML = CROSS;
    const detail = s.detail || (snap.mode === 'first' && s.status === 'todo' && s.id === 'runners' ? '2 GB' : '');
    li.append(dot, el('span', 'sn', s.title), el('span', 'sd', detail));
    ol.append(li);
  }
  return ol;
}

function button(cls: string, text: string, onClick: (e: MouseEvent) => unknown) {
  const b = el('button', cls, text);
  b.addEventListener('click', onClick);
  return b;
}

function field(id: string, label: string, control: HTMLElement, input: HTMLInputElement = control as HTMLInputElement) {
  const f = el('div', 'fld');
  const l = el('label', '', label);
  l.htmlFor = id;
  input.id = id;
  f.append(l, control);
  return f;
}

function input(type: string, cls = 'in') {
  const i = el('input', cls);
  i.type = type;
  return i;
}

function actions(...buttons: HTMLElement[]) {
  const act = el('div', 'act');
  act.append(...buttons);
  return act;
}

type Ask = NonNullable<Snap['ask']>;

// Tokens 5.4, open point 17 (b): the one account. It becomes the admin, then the app signs in with it for you
function accountPane(ask: Ask) {
  const pane = el('form', 'pane');
  const prev = typedEmail;
  const email = input('email');
  email.value = prev;
  email.placeholder = 'you@studio';
  email.autocomplete = 'username';
  const pass = input('password');
  pass.autocomplete = 'new-password';
  const error = ask.data?.error;
  const why = el('p', 'sm err', error || '');
  why.id = 'd-why';
  why.setAttribute('role', 'alert');
  if (error) {
    const bad = /email/i.test(error) ? email : pass;
    bad.setAttribute('aria-invalid', 'true');
    bad.setAttribute('aria-describedby', 'd-why');
  }
  const go = el('button', 'pri', 'Continue');
  go.type = 'submit';
  pane.append(el('h2', 'd', 'Your account'), field('d-email', 'Email', email), field('d-pass', 'Password', pass), why, el('p', 'mono xs mut', '12+ characters'), actions(go));
  pane.addEventListener('submit', (e) => {
    e.preventDefault();
    typedEmail = email.value.trim();
    window.helm.answer('admin', { email: typedEmail, password: pass.value });
  });
  setTimeout(() => (prev ? pass : email).focus());
  return pane;
}

// P10: the folder, Choose, the size to plan for
function modelsPane(ask: Ask) {
  const pane = el('div', 'pane');
  const dir = input('text', 'in mono');
  dir.readOnly = true;
  dir.value = ask.data?.dir || '~/helmstudio-models';
  const pick = el('div', 'pick');
  pick.append(
    dir,
    button('ghost', 'Choose', async () => {
      const chosen = await window.helm.chooseFolder(dir.value);
      if (chosen) dir.value = chosen;
    }),
  );
  dir.setAttribute('aria-label', 'Models folder');
  pane.append(el('h2', 'd', 'Models folder'), pick, el('p', 'mono xs mut', '50 GB+'), actions(button('pri', 'Continue', () => window.helm.answer('models', dir.value))));
  return pane;
}

// G14: "Step 3 failed", the last log lines, Show log and Try again (it resumes at that step)
function failPane(snap: Snap) {
  const i = snap.steps.findIndex((s) => s.status === 'fail');
  const box = el('div', 'one');
  box.append(
    brand(snap.mode === 'first' ? 'Setting up' : snap.mode === 'update' ? 'Updating' : 'Starting'),
    steps(snap, snap.mode === 'first' ? '' : 'mini'),
    el('h3', 'd err', `Step ${i + 1} failed`),
    lastLines(snap.tail.slice(-4)),
    actions(button('ghost', 'Show log', () => window.helm.showLog()), button('pri', 'Try again', () => window.helm.retry())),
  );
  return box;
}

// ---------- the error states (RedesignAssistantGlobal G14–G15)

const bigLogo = () => {
  const logo = el('span', 'logo lg');
  logo.innerHTML = LOGO.replace(/width="26" height="26"/, 'width="36" height="36"');
  return logo;
};

// G14: what is down, one row per part; Quit, Show log (the folder at app.log), Restart
function downPage(i: Extract<Issue, { kind: 'down' }>) {
  const d = el('div', 'down');
  const rows = el('ol', 'steps mini');
  for (const r of i.rows) {
    const li = el('li', `st ${r.ok ? 'done' : 'fail'}`);
    const dot = el('span', 'dot');
    dot.innerHTML = r.ok ? TICK : CROSS;
    li.append(dot, el('span', 'sn', r.title), el('span', 'sd', r.state));
    rows.append(li);
  }
  d.append(
    bigLogo(),
    el('h2', 'd', 'helmstudio stopped answering'),
    el('p', 'mut', `Since ${i.at} · work saved`),
    rows,
    el('p', 'mut sm', 'Checking…'),
    actions(
      button('ghost', 'Quit', () => window.helm.act('quit')),
      button('ghost', 'Show log', () => window.helm.act('log-folder')),
      button('pri', 'Restart', () => window.helm.act('restart')),
    ),
  );
  return d;
}

// G14: the browser's error code; Reload (it also reloads by itself when the studio answers)
function loadPage(i: Extract<Issue, { kind: 'load' }>) {
  const d = el('div', 'down lo');
  d.title = i.url;
  d.append(
    el('h2', 'd', i.crashed ? 'The page stopped' : 'The page didn’t load'),
    el('p', 'mono sm mut', i.code),
    actions(button('ghost', 'Show log', () => window.helm.showLog()), button('pri', 'Reload', () => window.helm.act('reload'))),
  );
  return d;
}

function lastLines(lines: string[]) {
  const log = el('pre', 'log', lines.join('\n'));
  log.setAttribute('aria-label', 'Last log lines');
  requestAnimationFrame(() => (log.scrollTop = log.scrollHeight));
  return log;
}

// G15: keeps stopping (5 in 10 minutes) or didn't start (set up again: ~2 GB); Restart runner, Show log
function runnerPane(i: RunnerIssue) {
  const u = el('div', 'upd');
  const keeps = i.what === 'keeps';
  const again = button('pri', i.busy ? 'Setting up…' : 'Restart runner', () => window.helm.act('restart-runner'));
  again.disabled = !!i.busy;
  const cause = el('p', 'mono xs mut', keeps ? '5 stops in 10 min' : '~2 GB download');
  if (!keeps && i.cause) cause.title = i.cause;
  u.append(
    el('h3', 'd err', keeps ? `The ${i.env} runner keeps stopping` : `The ${i.env} runner didn’t start`),
    cause,
    lastLines(i.lines || []),
    actions(button('ghost', 'Show log', () => window.helm.act('runner-log')), again),
  );
  return u;
}

// G15: the app holding the port, the next free one; Try again starts with the port in the field
function portPane(d: AskData, cls: string) {
  const u = el('div', cls);
  const port = input('text', 'in mono');
  port.inputMode = 'numeric';
  port.value = `${d.port}`;
  const pick = el('div', 'pick');
  pick.append(port);
  if (d.suggest) pick.append(button('ghost', `Use ${d.suggest}`, () => (port.value = `${d.suggest}`)));
  u.append(
    el('h3', 'd err', `Port ${d.port} is in use by ${d.holder}`),
    field('d-port', `Port for ${d.label}`, pick, port),
    actions(button('ghost', 'Show log', () => window.helm.showLog()), button('pri', 'Try again', () => window.helm.answer('port', port.value.trim()))),
  );
  return u;
}

// G15: the drive by its own name; Continue with what is there, or Choose folder…; it goes on by itself when it is back
function drivePane(d: AskData, cls: string) {
  const u = el('div', cls);
  const dir = el('p', 'mono xs mut', 'Starts when plugged in');
  dir.title = d.dir!;
  u.append(
    el('h3', 'd', `${d.volume} not connected`),
    dir,
    actions(
      button('ghost', 'Choose folder…', async () => {
        const chosen = await window.helm.chooseFolder(d.dir);
        if (chosen) window.helm.answer('drive', { dir: chosen });
      }),
      button('pri', 'Continue', () => window.helm.answer('drive', 'continue')),
    ),
  );
  return u;
}

// G15: under 10 GB, at most once a day
function diskPane(d: AskData, cls: string) {
  const u = el('div', cls);
  u.append(
    el('h3', 'd err', `Only ${d.free} GB free`),
    el('p', 'mono xs mut', `Needs 10 GB · ${d.disk}`),
    actions(button('ghost', 'Open storage', () => window.helm.act('open-storage')), button('pri', 'Continue anyway', () => window.helm.answer('disk', 'continue'))),
  );
  return u;
}

const CHECKS: Record<string, (d: AskData, cls: string) => HTMLElement> = { port: portPane, drive: drivePane, disk: diskPane };

function render(page: PageSnap | null) {
  if (!page) return;
  if (page.issue) {
    const issue = page.issue;
    const key = `issue ${JSON.stringify(issue)}`;
    if (paneKey === key) return;
    paneKey = key;
    root.replaceChildren(issue.kind === 'down' ? downPage(issue) : issue.kind === 'load' ? loadPage(issue) : runnerPane(issue));
    return;
  }
  const snap = page as Snap;
  const first = snap.mode === 'first';

  // a question fills the window (P10's models folder and account; G15's port, drive and disk)
  if (snap.ask) {
    const key = `ask ${snap.ask.kind} ${JSON.stringify(snap.ask.data)}`;
    if (paneKey === key) return; // keep what is typed
    paneKey = key;
    const kind = snap.ask.kind;
    root.replaceChildren(CHECKS[kind] ? CHECKS[kind](snap.ask.data, first ? 'pane' : 'upd') : kind === 'admin' ? accountPane(snap.ask) : modelsPane(snap.ask));
    return;
  }

  if (snap.error) {
    const key = `fail ${snap.error.step} ${snap.tail.join()}`;
    if (paneKey === key) return;
    paneKey = key;
    root.replaceChildren(failPane(snap));
    return;
  }
  paneKey = null;

  if (first) {
    const one = el('div', 'one');
    const foot = el('div', 'foot');
    foot.append(button('ghost', 'Show log', () => window.helm.showLog()));
    one.append(brand('Setting up'), el('p', 'mut sm', where(snap)), steps(snap), foot);
    root.replaceChildren(one);
  } else {
    const start = el('div', 'start');
    start.append(bigLogo(), el('h2', 'd', snap.mode === 'update' ? 'Updating…' : 'Starting…'), steps(snap, 'mini'));
    root.replaceChildren(start);
  }
}

window.helm.onUpdate(render);
window.helm.hello().then(render);
