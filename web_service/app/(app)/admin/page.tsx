import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-tabs";

/** Old links (plan 33, plan 62 P5): /admin's tabs live in Settings. */
export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const tab = (await searchParams).tab;
  if (tab === "providers") redirect(settingsHref("providers"));
  if (tab === "agents") redirect(settingsHref("pipelines"));
  redirect(settingsHref(tab === "hosts" || tab === "keys" ? tab : "users"));
}
