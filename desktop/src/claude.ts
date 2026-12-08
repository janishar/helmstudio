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

// ~/.claude.json, read only ({} when none)
function claudeJson(home: string): { mcpServers?: Record<string, { command?: unknown }>; projects?: Record<string, { mcpServers?: Record<string, { command?: unknown }> }> } {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')) || {};
  } catch {
    return {};
  }
}

// Claude Code's user-scope helmstudio server (~/.claude.json mcpServers); null when none
export const entry = (home: string): { command?: unknown } | null => claudeJson(home).mcpServers?.helmstudio ?? null;

// local-scope helmstudio servers (~/.claude.json projects[dir].mcpServers) other than this helm, in folders still there:
// Claude Code prefers them there over the user-scope one
export const shadows = (home: string, helm: string) =>
  Object.entries(claudeJson(home).projects || {})
    .filter(([dir, p]) => p?.mcpServers?.helmstudio && p.mcpServers.helmstudio.command !== helm && fs.existsSync(dir))
    .map(([dir, p]) => ({ dir, command: p.mcpServers!.helmstudio.command }));

// Connected: Claude Code runs this app's helm (no project's own server in its way) and app.json is there
export const connected = (home: string, helm: string) =>
  entry(home)?.command === helm && !shadows(home, helm).length && fs.existsSync(appJson(home));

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
  tokens: () => Promise<{ access: string; refresh: string } | null>; // the studio window's (its helm_at and helm_rt cookies)
  reload: () => Promise<void>; // reload the studio window once (it refreshes its tokens)
  replace: () => Promise<boolean>; // another helmstudio server is there: Replace (true) or Cancel
}

// Connect, step by step (plan 63 phase H 1–6); a step that fails undoes the earlier ones
export async function connect(c: Connect): Promise<CcState> {
  const claude = c.claude === undefined ? await findClaude(c.home, c.run) : c.claude;
  if (!claude) return { state: 'none' };
  if (!c.ready) return { state: 'failed', reason: 'Stack not running' };
  let r: Response;
  try {
    // the studio's own refresh token proves the session (API 1.147); checked, never spent
    const ask = async () => {
      const t = await c.tokens();
      return post(c, '/auth/session', 'POST', bearer(t?.access || ''), { refresh_token: t?.refresh || '' });
    };
    r = await ask();
    if (r.status === 401) (await c.reload(), (r = await ask()));
  } catch {
    return { state: 'failed', reason: 'Stack not running' };
  }
  let s: { access_token: string; refresh_token: string; user?: { email?: string } };
  try {
    if (r.status !== 201) throw new Error(`${r.status}`);
    s = (await r.json()) as typeof s;
    if (!s?.access_token || !s.refresh_token) throw new Error('no tokens');
  } catch {
    return { state: 'failed', reason: 'Sign-in failed' };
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
  const local = shadows(c.home, c.helm);
  if (((old && !isOurs(old.command)) || local.some((l) => !isOurs(l.command))) && !(await c.replace())) {
    await undo();
    return { state: 'off' };
  }
  try {
    for (const l of local) await c.run(claude, ['mcp', 'remove', 'helmstudio', '--scope', 'local'], { cwd: l.dir });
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
  const file = appJson(home);
  if (entry(home)?.command !== helm || !fs.existsSync(file)) return;
  const a = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (a.url === url) return;
  // a whole new file put in place (helm writes it the same way): a running helm never reads half of one.
  // ponytail: no lock shared with helm's app.json.lock (Node has no flock); a refresh in the same millisecond at start-up
  // could be overwritten by its older tokens, and that helm then answers Not signed in until Connect again.
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ ...a, url }, null, 2), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
}
