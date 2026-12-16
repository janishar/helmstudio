// The Mac app's bridge (desktop/src/ui/studio-preload.js, `window.helmDesktop`): absent in a browser; each call only
// when that build of the app offers it.
export type Desktop = {
  /** the word under a right-click in a text field and its suggestions (components/context-menu.tsx) */
  onSpelling?: (cb: (s: { word: string; suggestions: string[] }) => void) => void;
  replaceMisspelling?: (word: string) => void;
  addToDictionary?: (word: string) => void;
  /** this Mac's runner host name */
  localHost?: string;
  /** the folder dialog and Show in Finder (components/models/folders.tsx) */
  chooseFolder?: (current?: string) => Promise<string | null>;
  reveal?: (path: string) => Promise<boolean>;
  /** this Mac's runners (components/status.tsx) */
  restartRunners?: () => void;
  restartRunner?: (env: string) => void;
  showLog?: () => void;
  /** the studio's theme, so the app's own windows follow it (plan 62 HubSystem S12; components/kit.tsx DesktopTheme) */
  setTheme?: (theme: string) => void;
  /** plan 83 A10: set the stack's link address (null = off); the app re-issues the cert and restarts Kong and storage */
  setLink?: (address: string | null) => Promise<void>;
  /** plan 85: macOS's mic access, asked once when not determined (before getUserMedia); and System Settings ›
   * Privacy › Microphone (the Mixer's "Mic off in System Settings" Open) */
  micAccess?: () => Promise<"granted" | "denied" | "restricted" | "not-determined" | "unknown">;
  openMicSettings?: () => void;
};

export const desktop = () => (globalThis as { helmDesktop?: Desktop }).helmDesktop;
