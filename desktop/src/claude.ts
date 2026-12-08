// Connect Claude Code (plan 63 phase H; board docs/mock/RedesignPipelinesEntry.dc.html P13): Settings' "Claude Code"
// row. Connect gives helm its own session (POST /auth/session from the studio window's), writes it to
// ~/.config/helm/app.json for helm, and adds helm mcp with Claude Code's own CLI (never editing ~/.claude.json, which
// Claude Code writes too: read only here). Disconnect undoes it, best effort, and always ends Not connected. No Electron
// here: main.ts passes the studio window's token and its reload, so the tests drive it with a fake `claude`.
import fs from 'node:fs';
import path from 'node:path';
import type { CcState, Exec } from './types';

// off: Not connected · busy: Connecting… · on: Connected · none: Claude Code not found · failed: reason · Retry
export type { CcState };

// a HelmStudio app's own helm, wherever the app is (a moved or renamed copy too): replaced without asking
const OURS = /\/[^/]*helmstudio[^/]*\.app\/Contents\/Resources\/bin\/helm$/i;
export const isOurs = (command: unknown) => typeof command === 'string' && OURS.test(command);

export const appJson = (home: string) => path.join(home, '.config', 'helm', 'app.json');

// Claude Code's user-scope helmstudio server (~/.claude.json mcpServers), read only; null when none
export function entry(home: string): { command?: unknown } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers?.helmstudio ?? null;
  } catch {
    return null;
  }
}

// Connected: Claude Code runs this app's helm and app.json is there
export const connected = (home: string, helm: string) => entry(home)?.command === helm && fs.existsSync(appJson(home));

// `claude`: on PATH, in its usual install folders, else a login shell's (an app opened from Finder has a short PATH)
export async function findClaude(home: string, run: Exec, dirs = (process.env.PATH || '').split(':')): Promise<string | null> {
  const places = [...dirs.filter(Boolean), path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const d of places) {
    const f = path.join(d, 'claude');
    try {
      fs.accessSync(f, fs.constants.X_OK);
      return f;
    } catch {}
  }
  try {
    const f = (await run('/bin/zsh', ['-lc', 'command -v claude'], { signal: AbortSignal.timeout(5000) })).trim();
    return path.isAbsolute(f) ? f : null;
  } catch {
    return null;
  }
}

export interface Ctx {
  home: string;
  helm: string; // this app's Contents/Resources/bin/helm
  url: string; // the studio's URL helm uses (https with ca_file)
  httpUrl: string; // Kong's plain http port: this process's own calls (Node never trusts the stack's cert)
  secrets: string; // <stack>/deploy/secrets: helm_api_key, tls_ca
  run: Exec;
  claude?: string | null; // found already (tests); else findClaude
}

const key = (c: Ctx) => fs.readFileSync(path.join(c.secrets, 'helm_api_key'), 'utf8').trim();
const post = (c: Ctx, route: string, method: string, headers: Record<string, string>, body?: unknown) =>
  fetch(`${c.httpUrl}${route}`, {
    method,
    headers: { 'x-api-key': key(c), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

// a session signed out, best effort: an expired access token is refreshed first (helm saves its newest in app.json)
async function signOut(c: Ctx, s: { access_token?: string; refresh_token?: string }) {
  try {
    let r = await post(c, '/auth/signout', 'DELETE', bearer(s.access_token || ''));
    if (r.status === 401 && s.refresh_token) {
      const n = await post(c, '/auth/refresh', 'POST', {}, { refresh_token: s.refresh_token });
      if (n.ok) r = await post(c, '/auth/signout', 'DELETE', bearer(((await n.json()) as { access_token: string }).access_token));
    }
  } catch {}
}

export interface Connect extends Ctx {
  ready: boolean; // the stack started
  token: () => Promise<string | null>; // the studio window's access token (its helm_at cookie)
  reload: () => Promise<void>; // reload the studio window once (it refreshes its token)
  replace: () => Promise<boolean>; // another helmstudio server is there: Replace (true) or Cancel
}

// Connect, step by step (plan 63 phase H 1–6); a step that fails undoes the earlier ones
export async function connect(c: Connect): Promise<CcState> {
  const claude = c.claude === undefined ? await findClaude(c.home, c.run) : c.claude;
  if (!claude) return { state: 'none' };
  if (!c.ready) return { state: 'failed', reason: 'Stack not running' };
  let s: { access_token: string; refresh_token: string; user?: { email?: string } };
  try {
    const ask = async () => post(c, '/auth/session', 'POST', bearer((await c.token()) || ''));
    let r = await ask();
    if (r.status === 401) (await c.reload(), (r = await ask()));
    if (r.status !== 201) return { state: 'failed', reason: 'Sign-in failed' };
    s = (await r.json()) as typeof s;
  } catch {
    return { state: 'failed', reason: 'Stack not running' };
  }
  const file = appJson(c.home);
  const undo = async () => (fs.rmSync(file, { force: true }), signOut(c, s));
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          url: c.url,
          api_key_file: path.join(c.secrets, 'helm_api_key'),
          ca_file: path.join(c.secrets, 'tls_ca'),
          email: s.user?.email || '',
          access_token: s.access_token,
          refresh_token: s.refresh_token,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    fs.chmodSync(file, 0o600); // an earlier file keeps its mode
  } catch {
    await undo();
    return { state: 'failed', reason: 'Sign-in failed' };
  }
  const old = entry(c.home);
  if (old && !isOurs(old.command) && !(await c.replace())) {
    await undo();
    return { state: 'off' };
  }
  try {
    if (old) await c.run(claude, ['mcp', 'remove', 'helmstudio', '--scope', 'user']);
    // no key, token or URL in it: helm finds them in app.json
    await c.run(claude, ['mcp', 'add-json', 'helmstudio', JSON.stringify({ type: 'stdio', command: c.helm, args: ['mcp'], env: {} }), '--scope', 'user']);
  } catch {
    await undo();
    return { state: 'failed', reason: 'Couldn’t add server' };
  }
  return { state: 'on' };
}

// Disconnect: that session signed out, app.json deleted, the server removed only when it is a HelmStudio app's. Each
// part best effort: it always ends Not connected
export async function disconnect(c: Ctx): Promise<CcState> {
  const file = appJson(c.home);
  try {
    await signOut(c, JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {}
  fs.rmSync(file, { force: true });
  if (isOurs(entry(c.home)?.command)) {
    const claude = c.claude === undefined ? await findClaude(c.home, c.run) : c.claude;
    if (claude) await c.run(claude, ['mcp', 'remove', 'helmstudio', '--scope', 'user']).catch(() => {});
  }
  return { state: 'off' };
}

// each start while connected: app.json's url follows a port picked meanwhile (2c)
export function keepUrl(home: string, helm: string, url: string) {
  if (!connected(home, helm)) return;
  const file = appJson(home);
  const a = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (a.url !== url) fs.writeFileSync(file, JSON.stringify({ ...a, url }, null, 2), { mode: 0o600 });
}
