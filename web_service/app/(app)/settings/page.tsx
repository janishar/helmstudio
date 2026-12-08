import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InPipelines } from "@/components/admin/agents";
import { ApiKeysAdmin } from "@/components/admin/apikeys";
import { HostsAdmin } from "@/components/admin/hosts";
import { ProvidersAdmin } from "@/components/admin/providers";
import { UsersAdmin } from "@/components/admin/users";
import { AssistantScreen } from "@/components/assistant/page";
import { SettingsNav } from "@/components/hub";
import { PluginsScreen } from "@/components/plugins/plugins";
import { AccountSection, AppearanceSection, MemorySection } from "@/components/settings";
import { initial, serverApi } from "@/lib/server-api";
import { ADMIN_TABS, tabLabel, tabOf } from "@/lib/settings-tabs";

type Props = { searchParams: Promise<{ tab?: string; setup?: string; host?: string }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const tab = tabOf((await searchParams).tab);
  return { title: tab === "account" ? "Settings" : `${tabLabel(tab)} · Settings` };
}

/** Route /settings (plan 62 P5, RedesignHubSystem S1): one Settings for You (Account, Appearance, Memory), AI and
 * Studio (`?tab=`; `?tab=assistant&setup=1` opens the Assistant's setup, `?tab=hosts&host=` a host). The AI and
 * Studio tabs are admins only: anyone else gets a 404 (the APIs answer them 403 anyway). */
export default async function SettingsPage({ searchParams }: Props) {
  const { tab: t, setup, host } = await searchParams;
  const tab = tabOf(t);
  const api = await serverApi();
  const me = await initial(api.GET("/auth/me"));
  if (ADMIN_TABS.has(tab) && me && !me.roles.includes("admin")) notFound();
  const users = tab === "users" ? await initial(api.GET("/auth/admin/users")) : null;
  const body = {
    account: () => <AccountSection />,
    appearance: () => <AppearanceSection />,
    memory: () => <MemorySection />,
    assistant: () => <AssistantScreen setup={setup !== undefined} />,
    pipelines: () => <InPipelines />,
    providers: () => <ProvidersAdmin />,
    plugins: () => <PluginsScreen />,
    users: () => <UsersAdmin initialUsers={users?.users} />,
    hosts: () => <HostsAdmin host={host} />,
    keys: () => <ApiKeysAdmin />,
  }[tab]();
  return (
    <div className="flex min-w-0 flex-[999_1_560px] gap-4 px-5 pt-4 pb-6 max-md:flex-col">
      <SettingsNav tab={tab} />
      <main id="main" className="flex min-w-0 flex-1 flex-col gap-4">
        {body}
      </main>
    </div>
  );
}
