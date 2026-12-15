// Plan 83, the direct link: which addresses are accepted (a bind address, never a wildcard), what applyLink puts on the
// config, and the app's setLink (kept in settings.link, STACK_LINK and link.yml on, off removes both)
import test from 'node:test';
import net from 'node:net';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as r from '../src/rules';
import { forward, listenAddress } from '../src/forward';
import { stackSteps, layout } from '../src/stack';
import shipped from '../stack.json';
import type { RunnersApi } from '../src/stack';
import type { Cfg, Settings } from '../src/types';

test('an address: a LAN IPv4 or a tailnet or .local name; never empty, a wildcard or odd text', () => {
  for (const ok of ['192.168.1.20', '100.64.3.9', '10.0.0.2', 'studio-mac.local', 'Mac.tail1234.ts.net', 'mac']) assert.ok(r.validLink(ok), ok);
  assert.equal(r.validLink(' Mac.Local '), 'mac.local', 'trimmed, lower-cased');
  for (const bad of ['', ' ', '0.0.0.0', '0.1.2.3', '255.255.255.255', '224.0.0.1', '256.1.1.1', '1.2.3', '1.2.3.4.5', '::', '::1', '*', 'a b', 'a/b', 'mac:4443', 'x;rm', '-a.local', 'a..local', '1.2.3.4.5.6', null, undefined, 4, {}])
    assert.equal(r.validLink(bad), null, String(bad));
});

test('applyLink: STACK_LINK and link.yml on, off removes both; once only', () => {
  const c = structuredClone(shipped) as Cfg;
  const was = [...c.composeFiles];
  r.applyLink(c, '192.168.1.20');
  r.applyLink(c, '192.168.1.21');
  assert.equal(c.composeEnv.STACK_LINK, '192.168.1.21');
  assert.deepEqual(c.composeFiles, [...was, 'deploy/compose/link.yml']);
  r.applyLink(c, null);
  assert.equal('STACK_LINK' in c.composeEnv, false);
  assert.deepEqual(c.composeFiles, was);
  r.applyLink(c, '0.0.0.0');
  assert.deepEqual(c.composeFiles, was, 'a bad address opens nothing');
});

test('setLink keeps a good address, refuses a bad one, off forgets it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helm-link-'));
  process.env.HELMSTUDIO_HOME = dir;
  const s = { save() { s.saved = (s.saved || 0) + 1; } } as Settings & { saved?: number };
  const c = structuredClone(shipped) as Cfg;
  const steps = stackSteps({ p: layout(dir, dir), cfg: c, settings: s, runners: {} as RunnersApi });
  assert.match(steps.setLink('0.0.0.0')!, /^Not an address/);
  assert.match(steps.setLink('')!, /^Not an address/, 'empty is not off: off is null');
  assert.equal(s.link, undefined);
  assert.equal(s.saved, undefined);
  assert.equal(steps.setLink('Mac.local'), null);
  assert.equal(s.link, 'mac.local');
  assert.equal(c.composeEnv.STACK_LINK, 'mac.local');
  assert.ok(c.composeFiles.includes('deploy/compose/link.yml'));
  assert.equal(steps.setLink(null), null);
  assert.equal(s.link, undefined);
  assert.ok(!c.composeFiles.includes('deploy/compose/link.yml') && !c.composeEnv.STACK_LINK);
});

test('applyLink: STACK_LINK_BIND is 127.0.0.1 while a link is set, removed when off', () => {
  const c = structuredClone(shipped) as Cfg;
  r.applyLink(c, '192.168.1.20');
  assert.equal(c.composeEnv.STACK_LINK_BIND, '127.0.0.1');
  r.applyLink(c, null);
  assert.equal('STACK_LINK_BIND' in c.composeEnv, false);
});

test('forwarder: pipes bytes both ways, listens only on the given address', async () => {
  const echo = net.createServer((s) => s.on('data', (d) => s.write(`echo:${d}`)));
  await new Promise<void>((res) => echo.listen(0, '127.0.0.1', res));
  const target = (echo.address() as net.AddressInfo).port;
  const errors: Error[] = [];
  const fw = await forward('127.0.0.1', [0], (e) => errors.push(e), () => target); // 0: any free port
  const listening = await listenPort(fw);
  assert.equal(listening.address, '127.0.0.1', 'never a wildcard');
  const got = await new Promise<string>((res) => {
    const c = net.connect(listening.port, '127.0.0.1', () => c.write('hi'));
    c.on('data', (d) => (res(String(d)), c.destroy()));
  });
  assert.equal(got, 'echo:hi');
  fw.close();
  echo.close();
  assert.deepEqual(errors, []);
});

test('forwarder: a listen error is reported, not thrown; an address not ours is refused', async () => {
  const errors: Error[] = [];
  const f = await forward('192.0.2.77', [4443], (e) => errors.push(e));
  f.close();
  assert.match(errors[0].message, /Link 192\.0\.2\.77:4443/);
  await assert.rejects(listenAddress('192.0.2.77'), /not an address of this Mac/);
  assert.equal(await listenAddress('127.0.0.1'), '127.0.0.1');
});

const listenPort = async (f: { servers: net.Server[] }) => f.servers[0].address() as net.AddressInfo;
