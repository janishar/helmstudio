// The studio window's bridge (alpha.5 item 17, docs/mock/ContextMenus.dc.html frame 6): the spelling of the word under
// a right-click in a text field, for the page's own menu (components/context-menu.tsx), and its two spelling actions;
// the Models page's folders (plan 40, docs/mock/ModelFolders.dc.html): Browse… and Show / Open in Finder, on this Mac's
// host; the theme the studio shows (plan 62 S12), for this app's own windows; the mic's access and its settings (plan 85). Nothing else crosses: no Node, no other calls. The window's own page (ui/setup.html: the studio stopped
// answering, the page didn't load, a restart's start list) gets the setup page's calls instead, only as a file: page
import { contextBridge, ipcRenderer } from 'electron';
import type { HelmApi } from '../types';

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('helm', {
    onUpdate: (cb) => ipcRenderer.on('update', (_e, snap) => cb(snap)),
    hello: () => ipcRenderer.invoke('hello'),
    answer: (kind, value) => ipcRenderer.send('answer', kind, value),
    chooseFolder: (current) => ipcRenderer.invoke('choose-folder', current),
    showLog: () => ipcRenderer.send('show-log'),
    retry: () => ipcRenderer.send('retry'),
    act: (name) => ipcRenderer.send('act', String(name)),
    onTheme: (cb) => ipcRenderer.on('theme', (_e, t) => cb(String(t))),
  } satisfies Partial<HelmApi>);
}

contextBridge.exposeInMainWorld('helmDesktop', {
  onSpelling: (cb: (s: { word: string; suggestions: string[] }) => void) => ipcRenderer.on('spelling', (_e, s) => cb(s)),
  replaceMisspelling: (word: string) => ipcRenderer.send('replace-misspelling', String(word)),
  addToDictionary: (word: string) => ipcRenderer.send('add-to-dictionary', String(word)),
  // the native runner's host name (src/stack.js RUNNER_HOST)
  localHost: 'mac',
  chooseFolder: (current?: string | null) => ipcRenderer.invoke('studio-choose-folder', current == null ? undefined : String(current)),
  reveal: (p: string) => ipcRenderer.invoke('studio-reveal', String(p)),
  // plan 83: the direct link (a LAN IP or a tailnet or .local name; null = off) -> {error?, later?, restart?}
  setLink: (addr: string | null) => ipcRenderer.invoke('studio-set-link', addr == null ? null : String(addr)),
  // the studio's theme, so this app's own windows follow it (plan 62 HubSystem S12)
  setTheme: (theme: string) => ipcRenderer.send('studio-theme', String(theme)),
  // plan 85: the Mixer's Record: macOS's mic access (asks once) and Open (System Settings › Privacy › Microphone)
  micAccess: () => ipcRenderer.invoke('studio-mic-access'),
  openMicSettings: () => ipcRenderer.send('studio-mic-settings'),
});
