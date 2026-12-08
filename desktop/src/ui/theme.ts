// Our windows follow the studio's theme (plan 62 HubSystem S12): the main process puts it in the page's address and
// sends a change; with none yet (the first open) setup.css follows macOS's light or dark.
export function followTheme() {
  const set = (t: string | null) => {
    if (t) document.documentElement.dataset.theme = t;
  };
  set(new URLSearchParams(location.search).get('theme'));
  window.helm.onTheme?.(set);
}
