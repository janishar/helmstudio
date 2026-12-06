// The settings window, board frame 12: the VM's size (CPUs, memory, disk) within this Mac's limits. Save checks it in
// the main process, which asks Restart now or Later. Text goes in with textContent only.
import type { VmKey, VmState } from '../types';

const root = document.getElementById('root')!;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const FIELDS: [VmKey, string, string][] = [
  ['cpus', 'CPUs', 'For helmstudio’s services. Models run on the Mac itself, not here.'],
  ['memoryGB', 'Memory (GB)', 'Models don’t run here: they use the Mac’s own memory and GPU. The VM runs helmstudio’s services.'],
  ['diskGB', 'Disk (GB)', 'The images and the studio’s data. It can only grow.'],
];

function render({ vm, limits }: VmState) {
  const inputs: Record<string, HTMLInputElement> = {};
  const sec = el('section', 'sec');
  sec.setAttribute('aria-label', 'Virtual machine');
  const head = el('div', 'pgh');
  head.append(el('h3', 'd', 'Virtual machine'), el('span', 'mut sm', `This Mac: ${limits.cpus[1]} cores · ${limits.memoryGB[1]! + 4} GB`));
  sec.append(head);
  for (const [key, label, help] of FIELDS) {
    const [lo, hi] = limits[key];
    const f = el('div', 'fld');
    const l = el('label', '', label);
    l.htmlFor = `vm-${key}`;
    const i = el('input', 'in mono');
    Object.assign(i, { id: `vm-${key}`, type: 'number', step: 1, min: lo, value: vm[key] });
    if (hi != null) i.max = `${hi}`;
    inputs[key] = i;
    f.append(l, i, el('p', 'fine', `${help} ${hi == null ? `${lo} or more.` : `${lo} to ${hi}.`}`));
    sec.append(f);
  }
  const msg = el('p', '');
  const save = el('button', 'pri', 'Save');
  const act = el('div', 'act');
  act.append(el('span', 'mut sm', 'Saving restarts the VM.'), save);
  save.addEventListener('click', async () => {
    save.disabled = true;
    const r = await window.helm.vmSave(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])));
    save.disabled = false;
    msg.className = r.error ? 'bad sm' : 'note';
    msg.textContent = r.error || (r.later ? 'Saved. The VM uses it when it next starts.' : '');
  });
  const box = el('div', 'set');
  box.append(el('h2', 'd', 'Settings'), sec, msg, act);
  root.replaceChildren(box);
}

window.helm.vmHello().then(render);
