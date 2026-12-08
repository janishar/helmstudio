// Connect Claude Code (src/claude.ts, plan 63 phase H): a temp HOME, a fake `claude` that edits that HOME's
// .claude.json, and a fake auth API on 127.0.0.1. Never the real ~/.claude.json or ~/.config/helm.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { exec } from '../src/steps';
import * as cc from '../src/claude';

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('fs'), home = process.env.HOME, p = home + '/.claude.json', a = process.argv.slice(2);
fs.appendFileSync(home + '/claude.log', a.join(' ') + '\\n');
if (process.env.FAKE_CLAUDE_FAIL === a[1]) { console.error('failed'); process.exit(1); }
let j = {}; try { j = JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
j.mcpServers = j.mcpServers || {};
if (a[1] === 'add-json') { if (j.mcpServers[a[2]]) { console.error('exists'); process.exit(1); } j.mcpServers[a[2]] = JSON.parse(a[3]); }
if (a[1] === 'remove' && a[4] === 'local') { for (const [d, pr] of Object.entries(j.projects || {})) if (fs.existsSync(d) && fs.realpathSync(d) === process.cwd()) delete pr.mcpServers[a[2]]; }
else if (a[1] === 'remove') delete j.mcpServers[a[2]];
fs.writeFileSync(p, JSON.stringify(j));
`;

const HELM = '/Applications/HelmStudio.app/Contents/Resources/bin/helm';

// the fake auth API: the studio's token is at-studio; a session answers at-helm; signouts are recorded
function api() {
  const seen: string[] = [];
  const srv = http.createServer((req, res) => {
    const auth = req.headers.authorization || '';
    seen.push(`${req.method} ${req.url} ${auth}`);
    if (req.headers['x-api-key'] !== 'helm-key') return res.writeHead(401).end('{"detail":"key"}');
    if (req.method === 'POST' && req.url === '/auth/session') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const rt = JSON.parse(body || '{}').refresh_token;
        if (rt === 'rt-badjson') return res.writeHead(201).end('<html>');
        if (auth !== 'Bearer at-studio' || rt !== 'rt-studio') return res.writeHead(401).end('{"detail":"no"}');
        res.writeHead(201).end(JSON.stringify({ access_token: 'at-helm', refresh_token: 'rt-helm', user: { email: 'a@example.com' } }));
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/auth/refresh') return res.writeHead(200).end('{"access_token":"at-new","refresh_token":"rt-new"}');
    if (req.method === 'DELETE' && req.url === '/auth/signout') return res.writeHead(auth === 'Bearer at-expired' ? 401 : 204).end();
    res.writeHead(404).end();
  });
  return new Promise<{ url: string; seen: string[]; close: () => void }>((r) =>
    srv.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen, close: () => srv.close() })),
  );
}

async function setup(t: { after: (f: () => void) => void }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'));
  const prev = process.env.HOME;
  process.env.HOME = home; // the fake claude edits this HOME's .claude.json
  const bin = path.join(home, 'bin');
  const secrets = path.join(home, 'stack', 'deploy', 'secrets');
  fs.mkdirSync(bin);
  fs.mkdirSync(secrets, { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  fs.writeFileSync(path.join(secrets, 'helm_api_key'), 'helm-key\n');
  const a = await api();
  t.after(() => (a.close(), (process.env.HOME = prev), delete process.env.FAKE_CLAUDE_FAIL, fs.rmSync(home, { recursive: true, force: true })));
  const ctx: cc.Ctx = { home, helm: HELM, url: 'https://127.0.0.1:8320', httpUrl: a.url, secrets, run: exec, claude: path.join(bin, 'claude') };
  const connect = (o: Partial<cc.Connect> = {}) =>
    cc.connect({ ...ctx, ready: true, tokens: async () => ({ access: 'at-studio', refresh: 'rt-studio' }), reload: async () => {}, replace: async () => assert.fail('asked'), ...o });
  const log = () => (fs.existsSync(path.join(home, 'claude.log')) ? fs.readFileSync(path.join(home, 'claude.log'), 'utf8') : '');
  const setEntry = (command: string) => fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { helmstudio: { type: 'stdio', command, args: ['mcp'] } } }));
  return { home, ctx, a, connect, log, setEntry, appJson: cc.appJson(home) };
}

test('findClaude: on PATH first', async (t) => {
  const { home } = await setup(t);
  assert.equal(await cc.findClaude(home, exec, [path.join(home, 'none'), path.join(home, 'bin')]), path.join(home, 'bin', 'claude'));
});

test('isOurs: a HelmStudio app helm anywhere; anything else is foreign', () => {
  for (const c of [HELM, '/Users/a/Downloads/HelmStudio 2.app/Contents/Resources/bin/helm', '/Applications/helmstudio.app/Contents/Resources/bin/helm']) assert.ok(cc.isOurs(c), c);
  for (const c of ['helm', '/usr/local/bin/helm', '/Applications/HelmStudio.app/Contents/Resources/bin/helm-x', null]) assert.ok(!cc.isOurs(c), String(c));
});

test('connect: a session of its own in app.json (0600), then the server added by claude', async (t) => {
  const { home, ctx, a, connect, log, appJson } = await setup(t);
  assert.deepEqual(await connect(), { state: 'on' });
  assert.equal(fs.statSync(appJson).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(appJson)).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(fs.readFileSync(appJson, 'utf8')), {
    url: 'https://127.0.0.1:8320',
    api_key_file: path.join(ctx.secrets, 'helm_api_key'),
    ca_file: path.join(ctx.secrets, 'tls_ca'),
    email: 'a@example.com',
    access_token: 'at-helm',
    refresh_token: 'rt-helm',
  });
  assert.deepEqual(cc.entry(home), { type: 'stdio', command: HELM, args: ['mcp'], env: {} });
  assert.match(log(), /^mcp add-json helmstudio .* --scope user\n$/);
  assert.ok(cc.connected(home, HELM));
  assert.ok(!cc.connected(home, '/elsewhere/HelmStudio.app/Contents/Resources/bin/helm')); // a moved app: Not connected
  assert.deepEqual(a.seen, ['POST /auth/session Bearer at-studio']);
});

test('connect: our own entry (a moved app) is replaced without asking', async (t) => {
  const { home, connect, log, setEntry } = await setup(t);
  setEntry('/Users/a/Old/HelmStudio.app/Contents/Resources/bin/helm');
  assert.deepEqual(await connect(), { state: 'on' });
  assert.match(log(), /^mcp remove helmstudio --scope user\nmcp add-json helmstudio /);
  assert.equal(cc.entry(home)!.command, HELM);
});

test('connect: a foreign helmstudio asks; Cancel undoes, Replace replaces', async (t) => {
  const { home, a, connect, log, setEntry, appJson } = await setup(t);
  setEntry('helm');
  let asked = 0;
  assert.deepEqual(await connect({ replace: async () => (asked++, false) }), { state: 'off' });
  assert.equal(asked, 1);
  assert.ok(!fs.existsSync(appJson));
  assert.equal(cc.entry(home)!.command, 'helm');
  assert.equal(log(), '');
  assert.ok(a.seen.includes('DELETE /auth/signout Bearer at-helm'));
  assert.deepEqual(await connect({ replace: async () => true }), { state: 'on' });
  assert.equal(cc.entry(home)!.command, HELM);
});

test('connect: a 401 reloads the studio window once; still 401 is Sign-in failed', async (t) => {
  const { connect, appJson } = await setup(t);
  let tok = { access: 'stale', refresh: 'rt-stale' };
  let reloads = 0;
  const o = { tokens: async () => tok, reload: async () => (reloads++, (tok = { access: 'at-studio', refresh: 'rt-studio' }), undefined) };
  assert.deepEqual(await connect(o), { state: 'on' });
  assert.equal(reloads, 1);
  fs.rmSync(appJson);
  assert.deepEqual(await connect({ tokens: async () => null, reload: async () => {} }), { state: 'failed', reason: 'Sign-in failed' });
  assert.deepEqual(await connect({ tokens: async () => ({ access: 'at-studio', refresh: 'other' }), reload: async () => {} }), { state: 'failed', reason: 'Sign-in failed' });
  assert.deepEqual(await connect({ tokens: async () => ({ access: 'at-studio', refresh: 'rt-badjson' }) }), { state: 'failed', reason: 'Sign-in failed' });
  assert.ok(!fs.existsSync(appJson));
});

test('connect: no claude, stack not running, add fails (undone)', async (t) => {
  const { a, connect, appJson } = await setup(t);
  assert.deepEqual(await connect({ claude: null }), { state: 'none' });
  assert.deepEqual(await connect({ ready: false }), { state: 'failed', reason: 'Stack not running' });
  assert.deepEqual(await connect({ httpUrl: 'http://127.0.0.1:1' }), { state: 'failed', reason: 'Stack not running' });
  process.env.FAKE_CLAUDE_FAIL = 'add-json';
  assert.deepEqual(await connect(), { state: 'failed', reason: 'Couldn’t add server' });
  assert.ok(!fs.existsSync(appJson));
  assert.ok(a.seen.includes('DELETE /auth/signout Bearer at-helm'));
});

test('disconnect: signed out, app.json gone, our server removed; a foreign one kept; always Not connected', async (t) => {
  const { home, ctx, a, connect, log, setEntry, appJson } = await setup(t);
  await connect();
  // helm refreshed meanwhile and its access token expired: refreshed once more to sign out
  fs.writeFileSync(appJson, JSON.stringify({ ...JSON.parse(fs.readFileSync(appJson, 'utf8')), access_token: 'at-expired' }));
  assert.deepEqual(await cc.disconnect(ctx), { state: 'off' });
  assert.ok(!fs.existsSync(appJson));
  assert.equal(cc.entry(home), null);
  assert.ok(a.seen.includes('DELETE /auth/signout Bearer at-new'));
  assert.match(log(), /mcp remove helmstudio --scope user\n$/);
  setEntry('helm');
  assert.deepEqual(await cc.disconnect({ ...ctx, httpUrl: 'http://127.0.0.1:1' }), { state: 'off' });
  assert.equal(cc.entry(home)!.command, 'helm');
});

test('keepUrl: while connected, app.json follows the studio URL', async (t) => {
  const { home, connect, appJson } = await setup(t);
  cc.keepUrl(home, HELM, 'https://127.0.0.1:8321'); // not connected: nothing
  assert.ok(!fs.existsSync(appJson));
  await connect();
  cc.keepUrl(home, HELM, 'https://127.0.0.1:8321');
  assert.equal(JSON.parse(fs.readFileSync(appJson, 'utf8')).url, 'https://127.0.0.1:8321');
  assert.equal(fs.statSync(appJson).mode & 0o777, 0o600);
});

test("connect: a project's own helmstudio (local scope) is in the way: Not connected until replaced", async (t) => {
  const { home, connect, log, setEntry } = await setup(t);
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-proj-'));
  t.after(() => fs.rmSync(proj, { recursive: true, force: true }));
  await connect();
  const j = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
  j.projects = { [proj]: { mcpServers: { helmstudio: { command: 'helm', args: ['mcp'] } } }, '/gone/dir': { mcpServers: { helmstudio: { command: 'x' } } } };
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(j));
  assert.ok(!cc.connected(home, HELM));
  let asked = 0;
  assert.deepEqual(await connect({ replace: async () => (asked++, false) }), { state: 'off' });
  assert.equal(asked, 1);
  assert.deepEqual(await connect({ replace: async () => true }), { state: 'on' });
  assert.match(log(), /mcp remove helmstudio --scope local\nmcp remove helmstudio --scope user\nmcp add-json helmstudio /);
  assert.ok(cc.connected(home, HELM));
  setEntry(HELM);
});
