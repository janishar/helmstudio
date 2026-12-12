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
import { StorageSection } from "@/components/storage";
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
    storage: () => <StorageSection />,
    assistant: () => <AssistantScreen setup={setup !== undefined} />,
    pipelines: () => <InPipelines />,
    providers: () => <ProvidersAdmin />,
    plugins: () => <PluginsScreen />,
    users: () => <UsersAdmin initialUsers={users?.users} />,
    hosts: () => <HostsAdmin host={host} />,
    keys: () => <ApiKeysAdmin />,
  }[tab]();
  return (
    // the nav and <main> sit in the shell's row as any page's main and side panel do (main scrolls on its own); a
    // section's column and its side panel (an editor) sit side by side inside main, the panel sticky
    <>
      <SettingsNav tab={tab} />
      <main
        id="main"
        className="flex min-w-0 flex-[999_1_560px] flex-wrap content-start items-start gap-4 px-5 pt-4 pb-6 md:pl-0 min-[75rem]:flex-nowrap [&>.aside]:sticky [&>.aside]:top-0 [&>.aside]:m-0 [&>.aside]:max-w-[420px] [&>.aside]:max-h-[calc(100dvh-60px)] [&>.aside]:overflow-y-auto [&>div]:min-w-0 [&>div]:flex-[1_1_560px] [&>div]:max-w-[960px]"
      >
        {body}
      </main>
    </>
  );
}
