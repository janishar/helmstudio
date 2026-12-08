import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-tabs";

/** Old link (plan 33, plan 62 P5): the Assistant's page is Settings › Assistant; `?setup=1` still opens the setup. */
export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  const setup = (await searchParams).setup !== undefined;
  redirect(settingsHref("assistant", setup ? { setup: "1" } : undefined));
}
