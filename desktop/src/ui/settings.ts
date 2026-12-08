// The settings window (plan 62 P10; RedesignPipelinesEntry P11, HubSystem S12): the VM's size (CPUs, memory, disk) as
// steppers within this Mac's limits (rules.ts vmLimits), in the studio's theme. Save checks it in the main process, which
// asks Restart now or Later. Text goes in with textContent only.
import type { VmKey, VmState } from '../types';
import { followTheme } from './theme';

followTheme();
const root = document.getElementById('root')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// [key, label, unit, step]
const FIELDS: [VmKey, string, string, number][] = [
  ['cpus', 'CPUs', '', 1],
  ['memoryGB', 'Memory', ' GB', 1],
  ['diskGB', 'Disk', ' GB', 10],
];

function render({ vm, limits }: VmState) {
  const values: Record<string, HTMLInputElement> = {};
  const head = el('div', 'hd');
  head.append(el('h2', 'd', 'Virtual machine'), el('span', 'mono xs mut', `${limits.cpus[1]} cores · ${limits.memoryGB[1]! + 4} GB`));
  const rows = el('div');
  for (const [key, label, unit, step] of FIELDS) {
    const [lo, hi] = limits[key];
    const row = el('div', 'vr');
    const l = el('label', '', label);
    l.htmlFor = `vm-${key}`;
    // a number field between − and +: typed or stepped, the unit in its label for a screen reader
    const i = el('input');
    Object.assign(i, { id: `vm-${key}`, type: 'number', step: 1, min: lo, value: vm[key] });
    if (hi != null) i.max = `${hi}`;
    if (unit) i.setAttribute('aria-label', `${label} (GB)`);
    values[key] = i;
    const minus = el('button', '', '−');
    const plus = el('button', '', '+');
    minus.setAttribute('aria-label', `Less ${label.toLowerCase()}`);
    plus.setAttribute('aria-label', `More ${label.toLowerCase()}`);
    const sync = () => {
      const n = Number(i.value);
      minus.disabled = n <= lo;
      plus.disabled = hi != null && n >= hi;
    };
    const by = (d: number) => () => {
      const n = Math.round(Number(i.value) || lo) + d;
      i.value = `${Math.max(lo, hi == null ? n : Math.min(hi, n))}`;
      sync();
    };
    minus.addEventListener('click', by(-step));
    plus.addEventListener('click', by(step));
    i.addEventListener('input', sync);
    sync();
    const stp = el('span', 'stp');
    stp.append(minus, i);
    if (unit) stp.append(el('span', 'mono xs mut', unit.trim()));
    stp.append(plus);
    row.append(l, stp, el('span', 'mono xs mut rg', hi == null ? `${lo}+` : `${lo}–${hi}`));
    rows.append(row);
  }
  const msg = el('p', '');
  const save = el('button', 'pri', 'Save');
  const act = el('div', 'act');
  act.append(el('span', 'mono xs mut', 'Restarts VM'), save);
  save.addEventListener('click', async () => {
    save.disabled = true;
    const r = await window.helm.vmSave(Object.fromEntries(Object.entries(values).map(([k, i]) => [k, i.value])));
    save.disabled = false;
    msg.className = r.error ? 'sm err' : 'note';
    msg.textContent = r.error || (r.later ? 'Saved · used at the next start' : '');
  });
  const box = el('div', 'set');
  box.append(head, rows, el('p', 'xs mut', 'Models use the Mac, not the VM.'), msg, act);
  root.replaceChildren(box);
}

window.helm.vmHello().then(render);
