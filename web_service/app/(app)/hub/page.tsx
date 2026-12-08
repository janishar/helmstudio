import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-tabs";

/** Old link (plan 33 Hub; plan 62 P5 folds it into Settings): /hub is Settings › Assistant (`?setup=1` still opens
 * its setup), `?tab=pipelines|providers|plugins` the same tab there. */
export default async function HubPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; setup?: string }>;
}) {
  const { tab, setup } = await searchParams;
  if (tab === "pipelines" || tab === "providers" || tab === "plugins") redirect(settingsHref(tab));
  redirect(settingsHref("assistant", setup !== undefined ? { setup: "1" } : undefined));
}
