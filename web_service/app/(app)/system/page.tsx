import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApiKeysAdmin } from "@/components/admin/apikeys";
import { HostsAdmin } from "@/components/admin/hosts";
import { UsersAdmin } from "@/components/admin/users";
import { initial, serverApi } from "@/lib/server-api";

export const metadata: Metadata = { title: "System" };

/** Route /system (was /admin; plan 33): Users, `?tab=hosts` (`&host=` picks a host's card), `?tab=keys` (API keys). Anyone signed in who is not an
 * admin gets a 404 (the APIs answer them 403 anyway); when auth can't be reached the screens show their own errors.
 * The users list is read here; if that fails, the screen loads it itself and shows the error with Retry. */
export default async function SystemPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; host?: string }>;
}) {
  const api = await serverApi();
  const me = await initial(api.GET("/auth/me"));
  if (me && !me.roles.includes("admin")) notFound();
  const { tab, host } = await searchParams;
  if (tab === "hosts") return <HostsAdmin host={host} />;
  if (tab === "keys") return <ApiKeysAdmin />;
  const list = await initial(api.GET("/auth/admin/users"));
  return <UsersAdmin initialUsers={list?.users} />;
}
