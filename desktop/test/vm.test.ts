// The VM's size from the settings window (board frame 12): settings.vm over stack.json's, this Mac's limits, the
// colima start arguments, and Save's Later (kept for the next VM start) vs Restart now (stop, then start resized)
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as r from '../src/rules';
import { StepRunner } from '../src/steps';
import { stackSteps, layout } from '../src/stack';
import shipped from '../stack.json';
import type { RunnersApi } from '../src/stack';
import type { Cfg, Exec, Settings, Step, Vm } from '../src/types';

const cfg = shipped as Cfg;

const base = { cpus: 4, memoryGB: 2, diskGB: 60 };

test('settings.vm over stack.json: whole numbers only; the disk never below stack.json’s', () => {
  assert.deepEqual(cfg.vm, base, 'stack.json ships 4 CPUs, 2 GB, 60 GB');
  assert.deepEqual(r.vmOf(base, undefined), base);
  assert.deepEqual(r.vmOf(base, { cpus: 6, memoryGB: 8, diskGB: 100 }), { cpus: 6, memoryGB: 8, diskGB: 100 });
  assert.deepEqual(r.vmOf(base, { memoryGB: 8 }), { ...base, memoryGB: 8 }, 'one changed, the rest stack.json’s');
  assert.deepEqual(r.vmOf(base, { cpus: '6; x', memoryGB: 2.5, diskGB: 40 } as unknown as Vm), base, 'a hand-edited value is left out; no shrink');
});

test('limits from this Mac: CPUs 2..cores, memory 2..total-4 (at least 2), disk from the current disk to the free space', () => {
  const l = r.vmLimits({ cores: 12, totalGB: 32, freeGB: 412.7, currentDiskGB: null, base });
  assert.deepEqual(l, { cpus: [2, 12], memoryGB: [2, 28], diskGB: [60, 412] });
  const small = r.vmLimits({ cores: 1, totalGB: 5, freeGB: 20, currentDiskGB: 100, base });
  assert.deepEqual(small, { cpus: [2, 2], memoryGB: [2, 2], diskGB: [100, 100] }, 'never below the disk now, even with less free');
  assert.deepEqual(r.vmLimits({ cores: 8, totalGB: 16, freeGB: null, currentDiskGB: 80, base }).diskGB, [80, null], 'no top when free space is unknown');
  assert.equal(r.checkVm({ cpus: 6, memoryGB: 8, diskGB: 100 }, l), null);
  assert.equal(r.checkVm({ cpus: 6, memoryGB: 40, diskGB: 100 }, l), 'Memory: 2 to 28 GB, a whole number.');
  assert.equal(r.checkVm({ cpus: 1, memoryGB: 8, diskGB: 100 }, l), 'CPUs: 2 to 12, a whole number.');
  assert.equal(r.checkVm({ cpus: 6, memoryGB: 8, diskGB: 50 }, l), 'Disk: 60 to 412 GB, a whole number.', 'never shrinks');
  assert.equal(r.checkVm({ cpus: 6, memoryGB: 8.5, diskGB: 100 }, l), 'Memory: 2 to 28 GB, a whole number.');
  assert.equal(r.checkVm({ cpus: 6, memoryGB: 8, diskGB: 9000 }, { ...l, diskGB: [60, null] }), null);
});

test('colima start carries the size', () => {
  assert.deepEqual(r.colimaStart('helmstudio', { cpus: 6, memoryGB: 8, diskGB: 100 }), [
    'start', '--profile', 'helmstudio', '--vm-type', 'vz', '--arch', 'aarch64', '--runtime', 'docker',
    '--cpu', '6', '--memory', '8', '--disk', '100', '--mount-type', 'virtiofs',
  ]);
});

// this Mac's free space, fixed at 500 GiB (the tests' sizes never hang on the real disk's)
fs.statfsSync = (() => ({ bavail: 500 * 2 ** 30, bsize: 1 })) as unknown as typeof fs.statfsSync;

// a scratch home with the commands faked: colima status says stopped until colima start ran
function scratch(settings: Partial<Settings> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helm-vm-'));
  process.env.HELMSTUDIO_HOME = dir;
  const calls: string[] = [];
  let up = true;
  const fake: Exec = async (cmd, args) => {
    const line = `${path.basename(cmd)} ${args.join(' ')}`;
    calls.push(line);
    if (/^colima stop/.test(line)) up = false;
    if (/^colima start/.test(line)) up = true;
    if (/^colima status/.test(line) && !up) throw new Error('not running');
    return '';
  };
  const s = { save() { s.saved = (s.saved || 0) + 1; }, diskWarnedAt: Date.now(), ...settings } as Settings & { saved?: number };
  const stops: string[] = [];
  const runners = { stop: async () => void stops.push('runners') } as RunnersApi;
  const c = structuredClone(cfg);
  const p = layout(dir, dir);
  // a fixed Mac (12 cores, 32 GB, 400 GB free): the limits must not follow the machine the tests run on (a CI Mac is small)
  const steps = stackSteps({ p, cfg: c, settings: s, runners, host: { cores: 12, totalGB: 32, freeGB: 400 } });
  const vmStep = (list: Step[]) => new StepRunner({ steps: [list[0]], logFile: path.join(dir, 'log'), exec: fake });
  return { dir, p, c, s, calls, steps, stops, vmStep, setUp: (v: boolean) => (up = v) };
}

test('a saved size is checked and kept in settings.vm; a bad one is not', () => {
  const { s, c, steps } = scratch();
  assert.deepEqual(steps.vmState().vm, base);
  assert.deepEqual(steps.vmState().defaults, base);
  assert.match(steps.saveVm({ cpus: 2, memoryGB: 99999, diskGB: 60 })!, /^Memory: 2 to \d+ GB/);
  assert.equal(s.vm, undefined, 'nothing saved');
  assert.equal(steps.saveVm({ cpus: '2', memoryGB: '2', diskGB: '61' }), null, 'the form’s strings');
  assert.deepEqual(s.vm, { cpus: 2, memoryGB: 2, diskGB: 61 });
  assert.equal(s.saved, 1);
  assert.deepEqual(c.vm, s.vm);
});

test('the disk now (colima.yaml) is the floor: Save never shrinks it', () => {
  const { p, c, steps } = scratch();
  fs.mkdirSync(path.join(p.vm, c.profile), { recursive: true });
  fs.writeFileSync(path.join(p.vm, c.profile, 'colima.yaml'), 'cpu: 4\ndisk: 120\nmemory: 2\n');
  assert.equal(steps.vmState().limits.diskGB[0], 120);
  assert.equal(steps.saveVm({ cpus: 4, memoryGB: 2, diskGB: 100 })!.startsWith('Disk: 120'), true);
});

test('settings.vm from an earlier run reaches colima start', async () => {
  const { calls, steps, vmStep, setUp } = scratch({ vm: { cpus: 6, memoryGB: 3, diskGB: 80 } });
  setUp(false);
  assert.equal(await vmStep(steps.every).run(), 'done');
  assert.ok(calls.some((l) => l.includes('start --profile helmstudio') && l.includes('--cpu 6 --memory 3 --disk 80')), calls.join('\n'));
});

test('Later: kept, nothing stopped; the next VM start uses it', async () => {
  const { calls, steps, stops, vmStep, setUp } = scratch();
  assert.equal(steps.saveVm({ cpus: 3, memoryGB: 3, diskGB: 70 }), null);
  assert.deepEqual(calls, [], 'Later runs nothing');
  assert.deepEqual(stops, []);
  assert.equal(await vmStep(steps.every).run(), 'done');
  assert.deepEqual(calls, ['colima status --profile helmstudio'], 'a running VM keeps its size until it stops');
  setUp(false); // Quit, then open
  calls.length = 0;
  assert.equal(await vmStep(steps.every).run(), 'done');
  assert.ok(calls.at(-1)!.endsWith('--cpu 3 --memory 3 --disk 70 --mount-type virtiofs'), calls.join('\n'));
});

test('Restart now: the runners, the stack, then the VM stopped, and started with the new size (never deleted)', async () => {
  const { calls, steps, stops, vmStep } = scratch();
  assert.equal(steps.saveVm({ cpus: 3, memoryGB: 4, diskGB: 90 }), null);
  assert.equal(await vmStep(steps.resize).run(), 'done');
  assert.deepEqual(stops, ['runners']);
  assert.deepEqual(
    calls.map((l) => l.split(' ').slice(0, 2).join(' ')),
    ['docker compose', 'colima stop', 'colima status', 'colima start'],
  );
  assert.ok(calls[0].endsWith(' down'));
  assert.ok(calls[3].includes('--cpu 3 --memory 4 --disk 90'));
  assert.ok(!calls.some((l) => /colima (delete|prune)|down -v|--volumes/.test(l)), 'the VM and its data stay');
  assert.deepEqual(steps.resize.slice(1).map((x) => x.id), ['services', 'runners'], 'then the stack and the runners again');
});
