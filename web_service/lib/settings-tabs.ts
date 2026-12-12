// One Settings' sections (plan 62 P5, RedesignHubSystem S1), shared by the server pages (the redirects) and the nav.

export type SettingsTab =
  | "account"
  | "appearance"
  | "memory"
  | "storage"
  | "assistant"
  | "pipelines"
  | "providers"
  | "plugins"
  | "users"
  | "hosts"
  | "keys";

/** The nav's groups in order: You (anyone), AI and Studio (admins). */
export const GROUPS: [string, [SettingsTab, string][]][] = [
  [
    "You",
    [
      ["account", "Account"],
      ["appearance", "Appearance"],
      ["memory", "Memory"],
      ["storage", "Storage"],
    ],
  ],
  [
    "AI",
    [
      ["assistant", "Assistant"],
      ["pipelines", "In pipelines"],
      ["providers", "Providers"],
      ["plugins", "Plugins"],
    ],
  ],
  [
    "Studio",
    [
      ["users", "Users"],
      ["hosts", "Hosts"],
      ["keys", "API keys"],
    ],
  ],
];
export const SETTINGS_TABS = GROUPS.flatMap(([, t]) => t.map(([id]) => id));
/** The tabs only an admin sees (the rest are You). */
export const ADMIN_TABS = new Set<SettingsTab>(GROUPS.slice(1).flatMap(([, t]) => t.map(([id]) => id)));
/** A section's name ("API keys"). */
export const tabLabel = (t: SettingsTab) =>
  GROUPS.flatMap(([, x]) => x).find(([id]) => id === t)![1];
/** `tab` if it is a section, else Account. */
export const tabOf = (t?: string | null): SettingsTab =>
  SETTINGS_TABS.includes(t as SettingsTab) ? (t as SettingsTab) : "account";

/** A section's address: /settings is Account. */
export function settingsHref(tab: SettingsTab, extra?: Record<string, string>) {
  const q = new URLSearchParams(tab === "account" ? {} : { tab });
  for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v);
  const s = q.toString();
  return s ? `/settings?${s}` : "/settings";
}
