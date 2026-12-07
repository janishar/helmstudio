/** A greyed menu row's reason: our own tip (Menus 1.5), tied by aria-describedby, not the browser's title. */
export const why = (el: Element) =>
  document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
