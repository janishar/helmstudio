// The step runner with faked commands: success, a failure then Try again resuming at that step, cancel, an ask;
// plus the images step (pull, or the developer switch's copy) and the admin form's checks
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { StepRunner, exec } from '../src/steps';
import { validateAdmin, stackSteps, layout, imagesCfg } from '../src/stack';
import shipped from '../stack.json';
import { version } from '../package.json';
import type { AskData, Cfg, Cmd, Ctx, Exec, Pipe, RunOpts, Settings, Snapshot } from '../src/types';
import type { RunnersApi } from '../src/stack';

const cfg = shipped as Cfg;

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'helm-steps-'));

function setup({ failOn = { value: null as string | null } } = {}) {
  const dir = tmp();
  const calls: string[] = [];
  const fake = async (cmd: string) => {
    calls.push(cmd);
    if (cmd === failOn.value) throw new Error(`${cmd}: no such host`);
    return 'ok';
  };
  const steps = ['a', 'b', 'c'].map((id) => ({ id, title: `Step ${id}`, hint: `hint ${id}`, run: (c: Ctx) => c.run(id, []) }));
  const runner = new StepRunner({ steps, stateFile: path.join(dir, 'state.json'), logFile: path.join(dir, 'log'), exec: fake });
  return { dir, calls, runner, failOn };
}

test('runs every step in order and records them', async () => {
  const { runner, calls, dir } = setup({ failOn: { value: null } });
  assert.equal(await runner.run(), 'done');
  assert.deepEqual(calls, ['a', 'b', 'c']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).done, ['a', 'b', 'c']);
});

test('a failure stops there; Try again resumes at the failed step', async () => {
  const failOn = { value: 'b' as string | null };
  const { runner, calls } = setup({ failOn });
  assert.equal(await runner.run(), 'failed');
  const snap = runner.snapshot();
  assert.deepEqual(snap.steps.map((s) => s.status), ['done', 'fail', 'todo']);
  assert.equal(snap.error!.title, 'Step b failed');
  assert.equal(snap.error!.message, 'hint b');
  assert.match(snap.tail.at(-1)!, /no such host/);
  failOn.value = null;
  assert.equal(await runner.run(), 'done');
  assert.deepEqual(calls, ['a', 'b', 'b', 'c']); // a is not run again
});

test('a new runner on the same state file resumes too (app restarted)', async () => {
  const failOn = { value: 'c' as string | null };
  const { runner, dir } = setup({ failOn });
  await runner.run();
  const calls: string[] = [];
  const steps = ['a', 'b', 'c'].map((id) => ({ id, title: id, run: async () => calls.push(id) }));
  const again = new StepRunner({ steps, stateFile: path.join(dir, 'state.json'), logFile: path.join(dir, 'log') });
  assert.equal(await again.run(), 'done');
  assert.deepEqual(calls, ['c']);
});

test('cancel stops the running command and leaves the step to do', async () => {
  const dir = tmp();
  const steps = [{ id: 'x', title: 'X', run: (c: Ctx) => c.run('sleep', ['30']) }];
  const runner = new StepRunner({ steps, stateFile: path.join(dir, 's.json'), logFile: path.join(dir, 'log'), exec });
  const done = runner.run();
  setTimeout(() => runner.cancel(), 100);
  const t0 = Date.now();
  assert.equal(await done, 'cancelled');
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(runner.snapshot().steps[0].status, 'todo');
  assert.ok(!fs.existsSync(path.join(dir, 's.json')));
});

test('ask waits for the answer and never logs it', async () => {
  const dir = tmp();
  let got: { password?: string } | undefined;
  const steps = [{ id: 'q', title: 'Q', run: async (c: Ctx) => (got = await c.ask<{ password: string }>('admin')) }];
  const runner = new StepRunner({ steps, logFile: path.join(dir, 'log') });
  runner.on('update', (s: Snapshot) => s.ask && runner.answer('admin', { password: 'secret-value-123' }));
  assert.equal(await runner.run(), 'done');
  assert.equal(got!.password, 'secret-value-123');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'log'), 'utf8'), /secret-value/);
});

test('real exec: a failing command reports its last line', async () => {
  await assert.rejects(exec('/bin/sh', ['-c', 'echo first; echo "the reason" >&2; exit 3']), /the reason/);
});

test('admin account checks', () => {
  const ok = { email: 'a@b.co', password: 'twelve chars' };
  assert.equal(validateAdmin(ok), null);
  assert.match(validateAdmin({ ...ok, email: 'nope' })!, /email/);
  assert.match(validateAdmin({ ...ok, password: 'short' })!, /12/);
  assert.match(validateAdmin({ ...ok, password: "it's twelve+" })!, /quote/);
});

test('first open: the models folder, then the one account, both before the download; the account goes to the app once', async () => {
  const dir = tmp();
  const saved: Settings = { keepRunning: true, save() {} };
  const accounts: unknown[] = [];
  const steps = stackSteps({ p: layout(dir, dir), cfg, settings: saved, runners: {} as RunnersApi, onAccount: (a) => accounts.push(a) }).first.filter((s) => s.id === 'images');
  const asked: string[] = [];
  const fake: Exec = async (_cmd, args) => {
    if (asked.length < 2) throw new Error('downloaded before the questions');
    return args[0] === 'image' ? 'sha256:1 500000000\n' : '';
  };
  const runner = new StepRunner({ steps, logFile: path.join(dir, 'log'), exec: fake, pipe: async () => {} });
  runner.on('update', (s: Snapshot) => {
    if (!s.ask || asked.at(-1) === `${s.ask.kind} ${s.ask.data.error}`) return;
    asked.push(`${s.ask.kind} ${s.ask.data.error}`);
    if (s.ask.kind === 'models') runner.answer('models', path.join(dir, 'models'));
    else runner.answer('admin', asked.length === 2 ? { email: 'a@b.co', password: 'short' } : { email: ' a@b.co ', password: 'twelve chars' });
  });
  assert.equal(await runner.run(), 'done');
  assert.deepEqual(asked, ['models undefined', 'admin null', 'admin At least 12 characters']);
  assert.equal(saved.modelsDir, path.join(dir, 'models'));
  assert.equal(fs.readFileSync(path.join(dir, 'stack', 'auth_service', '.env'), 'utf8'), "ADMIN_EMAIL='a@b.co'\nADMIN_PASSWORD='twelve chars'\n");
  assert.deepEqual(accounts, [{ email: 'a@b.co', password: 'twelve chars' }]);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'log'), 'utf8'), /twelve chars/);
});

// the images step alone, on a StepRunner whose commands are faked: inVM(img) says whether the VM's Docker has it
function imagesRun({ inVM, onHost = (_img: string) => true, local = false, manifest = false }: { inVM: Set<string>; onHost?: (img: string) => boolean; local?: boolean; manifest?: boolean }) {
  const dir = tmp();
  process.env.HELMSTUDIO_HOME = dir;
  if (local) process.env.HELMSTUDIO_LOCAL_IMAGES = '1';
  else delete process.env.HELMSTUDIO_LOCAL_IMAGES;
  // asked already: the models folder and the account
  fs.mkdirSync(path.join(dir, 'stack', 'auth_service'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'stack', 'auth_service', '.env'), "ADMIN_EMAIL='a@b.co'\n");
  const steps = stackSteps({ p: layout(dir, dir), cfg, settings: { modelsDir: dir } as Settings, runners: {} as RunnersApi }).first.filter((s) => s.id === 'images');
  delete process.env.HELMSTUDIO_LOCAL_IMAGES;
  const calls: { args: string[]; vm: boolean }[] = [];
  const fake: Exec = async (cmd, args, { env, onLine } = {}) => {
    calls.push({ args, vm: Boolean(env!.DOCKER_HOST) });
    const img = args.at(-1)!;
    if (args[0] === 'image') {
      if (env!.DOCKER_HOST ? !inVM.has(img) : !onHost(img)) throw new Error(`No such image: ${img}`);
      return 'sha256:1 500000000\n';
    }
    if (args[0] === 'manifest') {
      if (!manifest) throw new Error('no manifest');
      const layer = (d: string, size: number) => ({ digest: `sha256:${d.repeat(64)}`, size });
      return JSON.stringify([{ Descriptor: { platform: { architecture: 'arm64', os: 'linux' } }, OCIManifest: { layers: [layer('a', 400e6), layer('b', 200e6)] } }]);
    }
    if (args[0] === 'pull') {
      ['aaaaaaaaaaaa: Pulling fs layer', 'bbbbbbbbbbbb: Already exists', 'aaaaaaaaaaaa: Pull complete', `Status: Downloaded ${img}`].forEach((l) => onLine!(l));
      inVM.add(img);
    }
    return '';
  };
  const pipes: unknown[] = [];
  const pipe: Pipe = async (a: Cmd, b: Cmd) => void pipes.push([a.args, b.args, Boolean(a.env!.DOCKER_HOST), Boolean(b.env!.DOCKER_HOST)]);
  const runner = new StepRunner({ steps, logFile: path.join(dir, 'log'), exec: fake, pipe });
  return { runner, calls, pipes };
}

test('images: the released ones, pulled into the VM when missing', async () => {
  const [kong, auth] = cfg.images;
  const { runner, calls, pipes } = imagesRun({ inVM: new Set(cfg.images.filter((i) => i !== kong && i !== auth)) });
  const seen: number[] = [];
  runner.on('update', (s: Snapshot) => s.steps[0].progress != null && seen.push(s.steps[0].progress));
  assert.equal(await runner.run(), 'done');
  const pulls = calls.filter((c) => c.args[0] === 'pull');
  assert.deepEqual(pulls.map((c) => c.args), [['pull', kong], ['pull', auth]]);
  assert.ok(pulls.every((c) => c.vm)); // the VM's Docker; nothing asks this Mac's
  assert.ok(calls.every((c) => c.vm));
  assert.equal(pipes.length, 0);
  assert.deepEqual(seen.slice(0, 5), [0, 0, 0.25, 0.5, 0.5]); // per image, then per layer done
  assert.equal(runner.snapshot().steps[0].detail, '6.5 GB on disk'); // first open: all thirteen images' own sizes
  assert.match(fs.readFileSync(runner.logFile, 'utf8'), /Pull complete/);
});

test('images: the released names carry the app version', () => {
  assert.equal(cfg.composeEnv.IMAGE_TAG, version);
  const ours = cfg.images.filter((i) => i.startsWith(cfg.composeEnv.IMAGE_PREFIX));
  assert.equal(ours.length, 10); // media-tools too (owner, 2026-11-25); code and code-exec (plan 59)
  assert.ok(ours.every((i) => i.endsWith(`:${version}`)));
});

test('images: HELMSTUDIO_LOCAL_IMAGES=1 copies make prod\'s images from this Mac instead', async () => {
  const local = imagesCfg(cfg, true);
  assert.equal(local.composeEnv.IMAGE_PREFIX, 'helmstudio/');
  assert.equal(local.composeEnv.IMAGE_TAG, 'prod');
  assert.ok(local.images.includes('helmstudio/kong:prod') && local.images.includes('postgres:18.7-alpine3.24'));
  const { runner, calls, pipes } = imagesRun({ inVM: new Set(local.images.filter((i) => i !== 'helmstudio/web:prod')), local: true });
  assert.equal(await runner.run(), 'done');
  assert.equal(calls.filter((c) => c.args[0] === 'pull').length, 0);
  assert.deepEqual(pipes, [[['save', 'helmstudio/web:prod'], ['load'], false, true]]);
});

test('images: byte progress from the registry\'s layer sizes', async () => {
  const [kong] = cfg.images;
  const { runner } = imagesRun({ inVM: new Set(cfg.images.filter((i) => i !== kong)), manifest: true });
  const seen: [number, string][] = [];
  runner.on('update', (s: Snapshot) => s.steps[0].progress != null && seen.push([s.steps[0].progress, s.steps[0].detail]));
  assert.equal(await runner.run(), 'done');
  // bbbb… already there, then aaaa… pulled; first open labels download and on disk (stack.json's estimate, then measured)
  assert.deepEqual(seen.slice(0, 2).map(([p, d]) => [p.toFixed(2), d]), [
    ['0.33', `0.2 of 0.6 GB download · ${cfg.imagesDiskGB} GB on disk`],
    ['1.00', `0.6 of 0.6 GB download · ${cfg.imagesDiskGB} GB on disk`],
  ]);
  assert.equal(runner.snapshot().steps[0].detail, '0.6 GB download · 6.5 GB on disk');
});

test('an error with its own title shows its words over the step\'s hint (2e: under 2 GB at any start)', async () => {
  const dir = tmp();
  const steps = [{ id: 'vm', title: 'VM', hint: 'The VM did not start.', run: async () => { throw Object.assign(new Error('About 6 GB of free disk is needed; 1 GB is free.'), { title: 'Check this Mac failed' }); } }];
  const runner = new StepRunner({ steps, logFile: path.join(dir, 'log') });
  assert.equal(await runner.run(), 'failed');
  assert.deepEqual([runner.error!.title, runner.error!.message], ['Check this Mac failed', 'About 6 GB of free disk is needed; 1 GB is free.']);
});

test('ask with until answers itself when it holds (2d: the drive is back)', async () => {
  const dir = tmp();
  let back = false;
  let got: unknown;
  const steps = [{ id: 'q', title: 'Q', run: async (c: Ctx) => (got = await c.ask('drive', {}, () => back)) }];
  const runner = new StepRunner({ steps, logFile: path.join(dir, 'log') });
  setTimeout(() => (back = true), 100);
  assert.equal(await runner.run(), 'done');
  assert.equal(got, 'auto');
});

// the every-open steps on a scratch home, the commands faked; free ports only (never the dev stack's or the app's)
async function everyRun({ settings, runners = { start: async () => {}, waitReady: async () => {} } }: { settings: Partial<Settings>; runners?: Partial<RunnersApi> }) {
  const dir = tmp();
  process.env.HELMSTUDIO_HOME = dir;
  process.env.HELM_HOME = path.join(dir, 'helm');
  const free = () => new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => r(port)); }); });
  const c = structuredClone(cfg);
  for (const k of ['KONG_HTTPS_PORT', 'KONG_HTTP_PORT', 'POSTGRES_HOST_PORT', 'NATS_HOST_PORT', 'S3_HOST_PORT', 'S3_TLS_HOST_PORT']) c.composeEnv[k] = `${await free()}`;
  for (const r of c.runners) r.healthPort = await free();
  fs.mkdirSync(path.join(dir, 'res', 'stack', '.tools'), { recursive: true });
  const calls: { cmd: string; args: string[]; env?: RunOpts['env'] }[] = [];
  const fake: Exec = async (cmd, args, o) => (calls.push({ cmd, args, env: o!.env }), '');
  const s = { save() {}, ...settings } as Settings;
  const steps = stackSteps({ p: layout(dir, path.join(dir, 'res')), cfg: c, settings: s, runners: runners as RunnersApi });
  return { dir, c, s, calls, steps, fake };
}

test('2c: a port another app holds asks for another; the picked one is saved and reaches compose and the studio address', async () => {
  const { c, s, calls, steps, fake, dir } = await everyRun({ settings: {} });
  const kong = Number(c.composeEnv.KONG_HTTPS_PORT);
  const held = net.createServer().listen(kong, '127.0.0.1');
  await new Promise((r) => held.once('listening', r));
  const runner = new StepRunner({ steps: steps.every.filter((x) => x.id === 'services'), logFile: path.join(dir, 'log'), exec: fake });
  let asked: AskData = {};
  let asks = 0;
  // first another of our own ports (asked again), then the suggested one
  runner.on('update', (snap: Snapshot) => {
    if (snap.ask?.kind !== 'port' || snap.steps[0].status !== 'ask') return;
    asked = snap.ask.data;
    if (++asks === 1) return runner.answer('port', c.composeEnv.POSTGRES_HOST_PORT);
    if (asks === 2) (held.close(), runner.answer('port', `${asked.suggest}`));
  });
  try {
    const out = await runner.run();
    assert.equal(out, 'done', JSON.stringify(runner.error));
  } finally {
    held.close();
  }
  assert.equal(asks, 2, 'a port another of ours uses is asked again');
  assert.deepEqual([asked.port, asked.holder, asked.label, asked.key], [kong, 'node', 'the studio', 'KONG_HTTPS_PORT']);
  assert.ok(asked.suggest! > kong);
  assert.deepEqual(s.ports, { KONG_HTTPS_PORT: asked.suggest });
  assert.equal(c.studioUrl, `https://127.0.0.1:${asked.suggest}`);
  const up = calls.find((x) => x.args.includes('up'));
  assert.equal(up!.env!.KONG_HTTPS_PORT, `${asked.suggest}`);
});

test('2d: a models folder on an unplugged drive asks; Continue starts the runners with what is there', async () => {
  let started = false;
  const { steps, fake, dir } = await everyRun({ settings: { modelsDir: '/Volumes/helm-test-not-there/models' }, runners: { start: async () => void (started = true), waitReady: async () => {} } });
  const runner = new StepRunner({ steps: steps.every.filter((x) => x.id === 'runners'), logFile: path.join(dir, 'log'), exec: fake });
  let asked: AskData | undefined;
  runner.on('update', (snap: Snapshot) => snap.ask?.kind === 'drive' && !asked && ((asked = snap.ask.data), runner.answer('drive', 'continue')));
  assert.equal(await runner.run(), 'done');
  assert.deepEqual(asked, { volume: 'helm-test-not-there', dir: '/Volumes/helm-test-not-there/models' });
  assert.ok(started);
});
