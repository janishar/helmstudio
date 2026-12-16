// Settings › Studio › Hosts › Add a machine (alpha.18 row 6, plan 83; docs/mock/Hosts.dc.html A1-A8): the admin names
// a machine, gets the one command to paste on it, sees it waiting with its clock; then Rename… and Remove… from its
// card's menu. The clock is pinned 30 min before the command expires. No machine joins (the fake stack has none).
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { ADMIN, signIn } from "./users";

test("add a machine: the command, waiting with its clock, rename, remove", async ({ page }) => {
  const name = `e2e${randomUUID().slice(0, 6).replace(/-/g, "")}`;
  await page.clock.install();
  await signIn(page, ADMIN);
  await page.goto("/settings?tab=hosts");
  await page.getByRole("button", { name: "Add a machine" }).click();
  const add = page.getByRole("dialog", { name: "Add a machine" });
  const make = add.getByRole("button", { name: "Make command" });
  await add.getByLabel("Name").fill("No Caps");
  await expect(add.getByText("a–z, 0–9 · 2–16")).toBeVisible();
  await add.getByLabel("Name").fill(name);
  await add.getByLabel("Label").fill("Studio PC");
  await expect(make).toBeDisabled(); // Tunnel (the default) needs the SSH line
  await add.getByLabel("SSH").fill("me@10.0.0.9");
  const made = page.waitForResponse(
    (r) => r.url().endsWith("/v1/studio/admin/hosts") && r.request().method() === "POST",
  );
  await make.click();
  const res = await made;
  expect(res.status(), await res.text()).toBe(201);
  const cmd = await res.json();
  await page.clock.setFixedTime(Date.parse(cmd.expires_at) - 30 * 60_000);

  // step 2: the one command for the machine, its status and clock
  await expect(add.getByText(`On ${name}`)).toBeVisible();
  await expect(add.locator("code").first()).toHaveText(cmd.command);
  await expect(add.getByRole("status")).toHaveText("Waiting for the machine…");
  await expect(add.getByText("Expires in 30 min")).toBeVisible();
  await add.getByRole("button", { name: "Done" }).click();
  await expect(add).toHaveCount(0);

  // its card waits for the first runner
  const card = page.getByRole("region", { name: `${name} Waiting` });
  await expect(card.getByRole("heading", { name: "Studio PC" })).toBeVisible();
  await expect(card.getByText("Tunnel")).toBeVisible();
  await expect(card.getByText("Expires in 30 min")).toBeVisible();

  // Rename… (the label only)
  await card.getByRole("button", { name: `More for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("dialog", { name: "Rename host" });
  await expect(rename.getByLabel("Id")).toHaveValue(name);
  await rename.getByLabel("Label").fill("Render box");
  await rename.getByRole("button", { name: "Save" }).click();
  await expect(rename).toHaveCount(0);
  await expect(card.getByRole("heading", { name: "Render box" })).toBeVisible();

  // Remove…
  await card.getByRole("button", { name: `More for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  const ask = page.getByRole("dialog", { name: `Remove ${name}?` });
  await ask.getByRole("button", { name: "Remove" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("region", { name: new RegExp(`^${name} `) })).toHaveCount(0);
});
