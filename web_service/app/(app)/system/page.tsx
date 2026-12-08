import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-tabs";

/** Old link (plan 33 System; plan 62 P5 folds it into Settings): /system is Settings › Users, `?tab=hosts` (`&host=`)
 * and `?tab=keys` the same tab there. */
export default async function SystemPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; host?: string }>;
}) {
  const { tab, host } = await searchParams;
  if (tab === "hosts") redirect(settingsHref("hosts", host ? { host } : undefined));
  redirect(settingsHref(tab === "keys" ? "keys" : "users"));
}
