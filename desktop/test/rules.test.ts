// The error states' rules (board Desktop.dc.html "Error states"): back-off, the health check, the port check, the
// disk rule, the quit rule
import test from 'node:test';
import assert from 'node:assert';
import * as r from '../src/rules';
import cfg from '../stack.json';

const MIN = 60000;

test('2b back-off: 2, 4, 8, 16, 32 s, then every minute', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(r.backoff), [2000, 4000, 8000, 16000, 32000, MIN, MIN]);
});

test('2b: 5 stops in 10 minutes gives up; older stops drop out; all quick is "didn\'t start"', () => {
  let stops: r.Stop[] = [];
  for (let i = 0; i < 4; i++) {
    const s = r.stopped(stops, i * MIN, false);
    assert.equal(s.giveUp, false);
    stops = s.stops;
  }
  const five = r.stopped(stops, 4 * MIN, true);
  assert.equal(five.giveUp, true);
  assert.equal(five.nostart, false, 'some ran longer than 5 s: keeps stopping');
  // the first stop is 10 minutes old by now: 4 in the window, keeps going
  assert.equal(r.stopped(stops, 10 * MIN, false).giveUp, false);
  let quick: r.Stop[] = [];
  for (let i = 0; i < 5; i++) quick = r.stopped(quick, i * 1000, true).stops;
  assert.equal(r.stopped(quick.slice(0, 4), 4000, true).nostart, true);
});

test('2a: a probe answers under 500; no answer, 502 and 503 are down', () => {
  assert.deepEqual([200, 307, 401, 404, 500, 502, 503, null, undefined].map(r.answers), [true, true, true, true, false, false, false, false, false]);
});

test('2a: the window after 3 misses in a row, 5 s re-checks, one notification per outage, none within 10 min', () => {
  const o = new r.Outage();
  assert.equal(o.every, 20000);
  assert.deepEqual(o.record(false, 0), { down: false, notify: false });
  assert.equal(o.every, 5000, 'checked again every 5 s after the first miss');
  assert.equal(o.since, 0);
  assert.deepEqual(o.record(false, 5000), { down: false, notify: false });
  assert.deepEqual(o.record(false, 10000), { down: true, notify: true });
  assert.deepEqual(o.record(false, 15000), { down: true, notify: false }, 'one per outage');
  o.record(true, 20000);
  assert.equal(o.every, 20000);
  assert.equal(o.since, null);
  for (const t of [3, 4]) o.record(false, t * MIN);
  assert.deepEqual(o.record(false, 5 * MIN), { down: true, notify: false }, 'a second outage within 10 minutes: no notification');
  o.record(true, 6 * MIN);
  for (const t of [20, 21]) o.record(false, t * MIN);
  assert.equal(o.record(false, 22 * MIN).notify, true, '10 minutes after the last one, it notifies again');
  o.record(true, 23 * MIN);
  assert.equal(o.record(false, 24 * MIN).down, false, 'a blip never takes the page away');
});

test('2e disk: under 2 GB stops, under 10 warns once a day, else ok', () => {
  const now = 10 * 24 * 60 * MIN;
  assert.equal(r.diskRule(1.5, 0, now), 'stop');
  assert.equal(r.diskRule(4, undefined, now), 'warn');
  assert.equal(r.diskRule(4, now - 60 * MIN, now), 'low', 'warned an hour ago: the tray only');
  assert.equal(r.diskRule(4, now - 24 * 60 * MIN, now), 'warn');
  assert.equal(r.diskRule(10, 0, now), 'ok');
});

test('2f quit: asks only when the stack will stop and runs are going', () => {
  assert.equal(r.quitAsks({ via: 'menu', keepRunning: true, runs: 2 }), true);
  assert.equal(r.quitAsks({ via: 'menu', keepRunning: true, runs: 0 }), false);
  assert.equal(r.quitAsks({ via: 'cmdq', keepRunning: false, runs: 1 }), true);
  assert.equal(r.quitAsks({ via: 'cmdq', keepRunning: true, runs: 3 }), false, '⌘Q with Keep running only hides');
  assert.equal(r.quitAsks({ via: 'shutdown', keepRunning: false, runs: 3 }), false);
  assert.equal(r.quitAsks({ via: 'update', keepRunning: false, runs: 3 }), false);
});

test('2c ports: every host port of stack.json, the first one another app holds, the next free one', async () => {
  const ports = r.hostPorts(cfg);
  assert.deepEqual(ports.map((p) => p.port), [8320, 8310, 5466, 4325, 8436, 8446, 8191, 8192, 8193, 8194]);
  assert.equal(ports[0].label, 'the studio');
  const held: Record<number, r.Holder> = { 8320: { name: 'node', ours: false }, 8321: { name: 'x', ours: false }, 5466: { name: 'helmstudio-vm', ours: true } };
  const clash = await r.portClash(ports, async (n) => held[n] || null);
  assert.deepEqual(clash, { key: 'KONG_HTTPS_PORT', label: 'the studio', port: 8320, holder: 'node', suggest: 8322 });
  assert.equal(await r.portClash(ports, async (n) => (n === 5466 ? held[n] : null)), null, 'our own VM holding it is fine');
  const other = await r.portClash(ports, async (n) => (n === 8191 ? { name: null, ours: false } : null));
  assert.equal(other!.holder, 'another app');
  assert.equal(other!.suggest, 8195, 'never one of the other ports (8192, 8193, 8194)');
  assert.deepEqual(r.lsofHolder('p4242\ncnode\nf21\n'), { pid: 4242, name: 'node' });
  assert.equal(r.lsofHolder(''), null);
});

test('2c ports: a picked port reaches compose, the studio address, NATS, S3 and the runners', () => {
  const c = r.applyPorts(structuredClone(cfg), { KONG_HTTPS_PORT: 8321, KONG_HTTP_PORT: 8311, NATS_HOST_PORT: 4326, S3_HOST_PORT: 8437, 'runner:mlx': 8199 });
  assert.equal(c.composeEnv.KONG_HTTPS_PORT, '8321');
  assert.equal(c.studioUrl, 'https://127.0.0.1:8321');
  assert.equal(c.composeEnv.PUBLIC_BASE_URL, 'https://127.0.0.1:8321');
  assert.equal(c.composeEnv.KONG_HTTP_PORT, '8311');
  assert.equal(r.httpUrl(c), 'http://127.0.0.1:8311', 'the health checks and sign-in follow the http port');
  const h = r.applyPorts(structuredClone(cfg), { KONG_HTTP_PORT: 8311 });
  assert.equal(h.studioUrl, 'https://127.0.0.1:8320', 'an older install\'s picked http port leaves the window on https');
  assert.equal(c.natsPort, 4326);
  assert.equal(c.composeEnv.NATS_HOST_PORT, '4326');
  assert.equal(c.s3Port, 8437);
  assert.equal(c.runners.find((x) => x.env === 'mlx')!.healthPort, 8199);
  assert.deepEqual(r.applyPorts(structuredClone(cfg), undefined), cfg);
  assert.deepEqual(r.applyPorts(structuredClone(cfg), { KONG_HTTP_PORT: '1; x', NATS_HOST_PORT: 80 }), cfg, 'a hand-edited port that is not one is left out');
  assert.deepEqual([1023, 1024, 65535, 65536, 8.5, NaN].map(r.validPort), [false, true, true, false, false, false]);
});

test('2d: a models folder on a volume that is not mounted', () => {
  const mounted = new Set(['/Volumes/T9']);
  const exists = (p: string) => mounted.has(p);
  assert.equal(r.missingVolume('/Volumes/Archive/models', exists), 'Archive');
  assert.equal(r.missingVolume('/Volumes/T9/helmstudio-models', exists), null);
  assert.equal(r.missingVolume('/Users/me/helmstudio-models', exists), null);
  assert.equal(r.missingVolume(undefined, exists), null);
});

test('row 34: the studio is https with HTTP/2 on its own port; http stays for the checks', () => {
  assert.equal(cfg.studioUrl, 'https://127.0.0.1:8320');
  assert.equal(cfg.composeEnv.PUBLIC_BASE_URL, cfg.studioUrl, 'signed file links under the address the window uses');
  assert.equal(cfg.composeEnv.WEB_COOKIE_SECURE, 'true');
  assert.ok(cfg.composeFiles.includes('deploy/compose/app-https.yml'));
  assert.equal(r.httpUrl(cfg), 'http://127.0.0.1:8310');
});

const A = `-----BEGIN CERTIFICATE-----
MIIBCTCBsAIJAIcDyQpuONYXMAoGCCqGSM49BAMCMAwxCjAIBgNVBAMMAWEwIBcN
MjYxMjA4MDgwMTI2WhgPMjEyNjExMTQwODAxMjZaMAwxCjAIBgNVBAMMAWEwWTAT
BgcqhkjOPQIBBggqhkjOPQMBBwNCAASfZ/vuFhbrt3ARMzZj1ptCOxMwe0+o2yJf
7vJY2pUNdCXAGLOlzRU+Ut3hv5BQfbfdg74kHxb2yEZXVTZqJobQMAoGCCqGSM49
BAMCA0gAMEUCIHG7DeEkApVPYZ3bU8FBg3z6Pa0OQmJJ6GY11meHQWZdAiEAl8pM
AGYPpeJSZ7DpG/Ul2KdSntIEwDwPFGjdcevg2g8=
-----END CERTIFICATE-----`;
const B = `-----BEGIN CERTIFICATE-----
MIIBCjCBsAIJAJpCB2ssvPP6MAoGCCqGSM49BAMCMAwxCjAIBgNVBAMMAWIwIBcN
MjYxMjA4MDgwMTI2WhgPMjEyNjExMTQwODAxMjZaMAwxCjAIBgNVBAMMAWIwWTAT
BgcqhkjOPQIBBggqhkjOPQMBBwNCAARCIUk2QbUErS07z2T/Y9dfvrnqLupiB7x2
7MJgeRmlAmo37kZwAf9RZk+mHFwc4SlJnUkQ3bDW6i5NMRPSUtdrMAoGCCqGSM49
BAMCA0kAMEYCIQCtgRJYAB+MsKOvw2fXOa67h2KsHEgYbnuGSXQV0RrUSwIhAMUd
uze4P16NBTHALRdoDWSjMWB5BE2P6f/20gCznTWZ
-----END CERTIFICATE-----`;

test('row 34: the studio session trusts exactly the stack\'s cert, on the studio\'s host only', () => {
  const url = 'https://127.0.0.1:8320';
  assert.equal(r.trustsCert('127.0.0.1', A, A, url), true);
  assert.equal(r.trustsCert('127.0.0.1', A + '\n', A.replace(/\n/g, '\r\n'), url), true, 'line endings do not matter');
  assert.equal(r.trustsCert('127.0.0.1', B, A, url), false, 'another cert: Chromium decides');
  assert.equal(r.trustsCert('localhost', A, A, url), false, 'another host');
  assert.equal(r.trustsCert('example.com', A, A, url), false);
  assert.equal(r.trustsCert('127.0.0.1', A, null, url), false, 'not made yet');
  assert.equal(r.trustsCert('127.0.0.1', 'junk', A, url), false);
  assert.equal(r.trustsCert('127.0.0.1', A, 'junk', url), false);
});

test('plan 85: the studio gets the mic (audio only), the clipboard and fullscreen; nothing else, no other origin', () => {
  const url = cfg.studioUrl;
  const page = new URL('/mixer', url).toString();
  assert.equal(r.allowsPermission('media', page, url, ['audio']), true);
  assert.equal(r.allowsPermission('media', page, url, ['audio', 'video']), false);
  assert.equal(r.allowsPermission('media', page, url, ['video']), false);
  assert.equal(r.allowsPermission('media', page, url, []), false);
  assert.equal(r.allowsPermission('media', 'https://evil.example/', url, ['audio']), false);
  for (const p of ['clipboard-sanitized-write', 'clipboard-read', 'fullscreen']) assert.equal(r.allowsPermission(p, page, url), true, p);
  for (const p of ['geolocation', 'notifications', 'midi', 'openExternal', 'display-capture']) assert.equal(r.allowsPermission(p, page, url), false, p);
  assert.equal(r.allowsPermission('fullscreen', 'not a url', url), false);
});
