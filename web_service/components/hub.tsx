"use client";
// One Settings (plan 62 P5, RedesignHubSystem S1): Hub, System and Settings fold into /settings. Its nav: You (Account,
// Appearance, Memory, Storage), AI (Assistant, In pipelines, Providers, Plugins) and Studio (Users, Hosts, API keys), each with
// its count; anyone who is not an admin sees You only. A section is `?tab=`; /hub and /system redirect here.
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAssistantApi, useUser } from "@/components/shell";
import { api } from "@/lib/api";
import {
  Bot,
  Brain,
  CircleUser,
  HardDrive,
  KeyRound,
  Palette,
  Plug,
  Server,
  Users,
  Workflow,
  Cloud,
  type LucideIcon,
} from "lucide-react";
import { GROUPS, settingsHref, type SettingsTab } from "@/lib/settings-tabs";

/** Each Settings section's icon, before its name (owner, 2026-12-08: "left panel redesign with icons on the left
 * side"). */
const TAB_ICON: Record<SettingsTab, LucideIcon> = {
  account: CircleUser,
  appearance: Palette,
  memory: Brain,
  storage: HardDrive,
  assistant: Bot,
  pipelines: Workflow,
  providers: Cloud,
  plugins: Plug,
  users: Users,
  hosts: Server,
  keys: KeyRound,
};

export { settingsHref, type SettingsTab };

type Counts = Partial<Record<SettingsTab, number>>;

/** The admin's counts, read again when the section changes (an added user shows on the next move). */
function useCounts(admin: boolean, tab: SettingsTab): Counts {
  const [c, setC] = useState<Counts>({});
  useEffect(() => {
    if (!admin) return;
    let live = true;
    const put = (k: SettingsTab, n: number | undefined) =>
      live && n != null && setC((x) => ({ ...x, [k]: n }));
    void api.GET("/v1/studio/admin/providers").then(
      (r) => put("providers", r.data?.providers.length),
      () => {},
    );
    void api.GET("/v1/studio/admin/plugins").then(
      (r) => put("plugins", r.data?.plugins.length),
      () => {},
    );
    void api.GET("/auth/admin/users").then(
      (r) => put("users", r.data?.users.length),
      () => {},
    );
    void api.GET("/v1/studio/hosts").then(
      (r) => put("hosts", r.data?.hosts.length),
      () => {},
    );
    void api.GET("/auth/admin/apikeys").then(
      (r) => put("keys", r.data?.api_keys.filter((k) => !k.revoked_at).length),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [admin, tab]);
  // the two shared jobs: Pipeline steps and Session names
  return { ...c, pipelines: 2 };
}

/** Settings' own nav (232 px; a scrolling row on a phone). */
export function SettingsNav({ tab }: { tab: SettingsTab }) {
  const me = useUser();
  const admin = !!me?.roles.includes("admin");
  const counts = useCounts(admin, tab);
  const on = !!useAssistantApi()?.status?.enabled;
  return (
    <nav aria-label="Settings" className="snav">
      <h2 className="max-md:hidden">Settings</h2>
      {GROUPS.filter((_, i) => admin || i === 0).map(([group, tabs]) => (
        <div key={group} role="group" aria-label={group} className="contents">
          <span className="gl" aria-hidden>
            {group}
          </span>
          {tabs.map(([id, label]) => {
            const Icon = TAB_ICON[id];
            return (
              <Link
                key={id}
                href={settingsHref(id)}
                aria-current={tab === id ? "page" : undefined}
                className="si"
              >
                <Icon size={15} aria-hidden className="sic" />
                {label}
                <span className="grow" />
                {id === "assistant" ? (
                  <i
                    className="sdot"
                    data-on={on || undefined}
                    aria-label={on ? "On" : "Off"}
                    role="img"
                  />
                ) : (
                  counts[id] != null && <span className="cn">{counts[id]}</span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

export function Switch({
  on,
  label,
  disabled,
  onClick,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className="sw"
      onClick={onClick}
    >
      <span />
    </button>
  );
}

/** A state chip on a section's header: On (a1), Off (t2) or Not set up (warn). */
export function StateChip({ chip }: { chip: "On" | "Off" | "Not set up" }) {
  const tone =
    chip === "On"
      ? { boxShadow: "inset 0 0 0 1px var(--a1)", color: "var(--a1)" }
      : chip === "Off"
        ? { boxShadow: "inset 0 0 0 1px var(--ln)", color: "var(--t2)" }
        : { boxShadow: "inset 0 0 0 1px var(--warn)", color: "var(--warn)" };
  return (
    <span className="stp" style={tone}>
      {chip}
    </span>
  );
}
