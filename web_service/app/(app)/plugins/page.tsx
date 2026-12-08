import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-tabs";

/** Old link (plan 33, plan 62 P5): Plugins is a tab of Settings. */
export default function PluginsPage() {
  redirect(settingsHref("plugins"));
}
