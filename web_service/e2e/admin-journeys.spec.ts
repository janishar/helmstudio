// Admin and settings as a real admin uses them (QA, 2026-11-24): one admin page for the file, fresh names per run, on
// the test stack's fakes. Boards: Providers, ProvidersModels, AdminAgents, AgentSettings, Users, ApiKeys, Hosts, Models,
// ModelDownload, Settings, SignIn, Landing; plans 25, 27, 28. The test stack must never reach a real provider: after
// picking the DeepSeek preset the admin points its Base URL at the fake's https address (the only test-only step).
// Global state (assistant settings, providers, key files, API keys, a downloaded variant) is read first and put back.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { script, sent } from "./fake";
import { ADMIN, newUser, signIn, type Creds } from "./users";

test.describe.configure({ mode: "serial" });

const SHOTS = process.env.E2E_SHOTS ?? "test-results/admin";
mkdirSync(SHOTS, { recursive: true });
const PROJECT = process.env.COMPOSE_PROJECT ?? "helmstudio-test";
if (PROJECT === "helmstudio") throw new Error("e2e never touches the dev stack");

const t = randomUUID().slice(0, 8);
const PROV = `ds-${t}`;
const TITLE = `DeepSeek ${t}`;
const KEYFILE = `e2e-key-${t}`;
const CUSTOM = `my-deepseek-${t}`;
const FAKE_REMOTE = "https://fake-openai:8443/v1";

let admin: Page;
let assistantBefore: unknown;
let apiKeyId = "";

const api = (p: Page) => ({
  get: async (path: string) => {
    const r = await p.request.get(`/api${path}`);
    expect(r.ok(), `GET ${path}: ${r.status()}`).toBeTruthy();
    return r.json();
  },
  put: (path: string, data: unknown) => p.request.put(`/api${path}`, { data }),
  del: (path: string) => p.request.delete(`/api${path}`),
});

async function signedIn(browser: Browser, c: Creds) {
  const p = await (await browser.newContext()).newPage();
  await signIn(p, c);
  return p;
}

test.beforeAll(async ({ browser }) => {
  admin = await signedIn(browser, ADMIN);
  assistantBefore = await api(admin).get("/v1/studio/admin/assistant");
});
test.afterAll(async () => {
  if (!admin) return;
  const a = api(admin);
  // put back what the file changed, whatever failed
  if (assistantBefore) {
    const s = assistantBefore as Record<string, unknown>;
    await a.put("/v1/studio/admin/assistant", {
      enabled: s.enabled,
      provider: s.provider ?? null,
      model: s.model ?? null,
      web_search: s.web_search ?? false,
      search_provider: s.search_provider ?? null,
      limits: s.limits,
    });
  }
  await a.del(`/v1/studio/admin/providers/${PROV}`);
  await a.del(`/v1/studio/admin/provider-keys/${KEYFILE}`);
  if (apiKeyId) await admin.request.delete(`/api/auth/admin/apikeys/${apiKeyId}`);
  await admin.context().close();
});
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus)
    await admin
      ?.screenshot({ path: `${SHOTS}/${info.title.split(" ")[0]}-failed.png`, fullPage: true })
      .catch(() => undefined);
});
const shot = (p: Page, name: string) =>
  p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

// ---- what the admin sees
/** The provider editor, a dialog since alpha.12 row 29. */
const panel = () => admin.getByRole("dialog", { name: "Provider" });
const field = (label: string | RegExp) => panel().getByLabel(label, { exact: true });
const row = (name: string) => admin.getByRole("row").filter({ hasText: name });
/** A provider's row (plan 62 P5 S4: a list, not a table). */
const prow = (name: string) =>
  admin.getByRole("list", { name: "Providers" }).getByRole("listitem").filter({ hasText: name });
const dock = (p: Page) => p.getByRole("navigation", { name: "Sections" });
const snav = (p: Page = admin) => p.getByRole("navigation", { name: "Settings" });

test("a01 add DeepSeek from the preset, with my own model name and less thinking", async () => {
  // plan 62 P5: the old link opens Settings › Providers
  await admin.goto("/admin?tab=providers");
  await expect(admin).toHaveURL(/\/settings\?tab=providers/);
  await expect(snav().getByRole("link", { name: /^Providers/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await admin.getByRole("button", { name: "Add provider" }).click();
  await expect(panel().getByRole("heading", { name: "Add provider" })).toBeVisible();
  await field("Preset").selectOption({ label: "DeepSeek" });
  // the preset fills the form
  await expect(panel().getByRole("group", { name: "Kind" }).getByRole("button", { name: "Remote" }))
    .toHaveAttribute("aria-pressed", "true"); // prettier-ignore
  await expect(field("Name")).toHaveValue("deepseek");
  await expect(field("Title")).toHaveValue("DeepSeek");
  await expect(field("Base URL")).toHaveValue("https://api.deepseek.com");
  await expect(field("Key file")).toHaveValue("deepseek");
  await expect(panel().getByRole("checkbox", { name: "Use deepseek-flash" })).toBeChecked();
  await expect(panel().getByRole("checkbox", { name: "Use deepseek-v4-pro" })).toBeChecked();
  await expect(panel().getByRole("radio", { name: "Default for deepseek-flash" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(panel().getByText("Missing", { exact: true })).toBeVisible();
  await expect(panel().getByText("Add the key to load all")).toBeVisible();
  await expect(panel().getByLabel("API key")).toBeVisible();
  await shot(admin, "a01-preset-filled");

  // test stack: never the real DeepSeek (see the file's head)
  await field("Name").fill(PROV);
  await field("Title").fill(TITLE);
  await field("Base URL").fill(FAKE_REMOTE);
  await field("Key file").fill(KEYFILE);
  await expect(panel().getByText("Save first to refresh")).toBeVisible();
  // my own model, by name
  await panel().getByLabel("Model id").fill(CUSTOM);
  await panel().getByLabel("Model id").press("Enter");
  const custom = panel()
    .getByRole("group", { name: "Models" })
    .locator("div")
    .filter({ hasText: CUSTOM })
    .first();
  await expect(panel().getByRole("checkbox", { name: `Use ${CUSTOM}` })).toBeChecked();
  await expect(custom.getByText("custom", { exact: true })).toBeVisible();
  // the flash model thinks less
  const think = panel().getByRole("radiogroup", { name: "Thinking for deepseek-flash" });
  await expect(think.getByRole("radio")).toHaveText(["Off", "Low", "High"]);
  await expect(think.getByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");
  await think.getByRole("radio", { name: "Low" }).click();
  await expect(think.getByRole("radio", { name: "Low" })).toHaveAttribute("aria-checked", "true");
  await shot(admin, "a01-before-save");
  await panel().getByRole("button", { name: "Save", exact: true }).click();

  const r = prow(TITLE);
  await expect(r).toHaveCount(1);
  await expect(r).toContainText(TITLE);
  await expect(r).toContainText("remote");
  await expect(r).toContainText(FAKE_REMOTE);
  await expect(r).toContainText(/\d+ models/);
  await expect(r).toContainText(`key file ${KEYFILE}`);
  await expect(r).not.toContainText("disabled");
  await expect(panel()).toBeHidden();
  await shot(admin, "a01-saved");
});

test("a02 a wrong key gets a plain error, then the right key is saved and the models load", async () => {
  await prow(TITLE).getByRole("button", { name: "Actions for this provider" }).click();
  await admin.getByRole("menu", { name: TITLE }).getByRole("menuitem", { name: "Edit…" }).click();
  await expect(panel().getByRole("heading", { name: TITLE })).toBeVisible();
  await expect(field("Name")).toHaveAttribute("readonly", "");
  await expect(panel().getByText("Missing", { exact: true })).toBeVisible();
  const key = panel().getByLabel("API key", { exact: true });
  const saveKey = panel().getByRole("button", { name: "Save key" });
  await expect(saveKey).toBeDisabled();

  await key.fill(`refused-${t}`);
  await saveKey.click();
  await expect(panel().getByRole("alert")).toHaveText("the provider refused this key; not saved");
  await expect(panel().getByText("Refused", { exact: true })).toBeVisible();
  await expect(key).toHaveValue("");
  await shot(admin, "a02-refused");

  await key.fill(`down-${t}`);
  await saveKey.click();
  await expect(panel().getByText("Couldn't check", { exact: true })).toBeVisible();
  const amber = panel().getByRole("alert").filter({ hasText: "HTTP 503" });
  await expect(amber.getByRole("button", { name: "Save anyway" })).toBeEnabled();
  await shot(admin, "a02-unreachable");

  await key.fill(`fake-ok-${t}`);
  await saveKey.click();
  await expect(panel().getByText("Found", { exact: true })).toBeVisible();
  await expect(panel().getByRole("button", { name: "Replace key" })).toBeVisible();
  await expect(panel().getByRole("button", { name: "Remove key" })).toBeVisible();
  await expect(panel().getByLabel("API key", { exact: true })).toHaveCount(0);
  expect(await admin.content()).not.toContain(`fake-ok-${t}`); // never shown again
  // the models come from the provider by themselves
  await expect(panel().getByText(/^\d+ found$/)).toBeVisible({ timeout: 30_000 });
  await expect(panel().getByRole("checkbox", { name: "Use fake-large" })).toBeVisible();
  await shot(admin, "a02-key-found");
  await panel().getByRole("button", { name: "Cancel" }).click();
  await expect(panel()).toBeHidden();
});

test("a03 test the provider from the list, switch it off and on", async () => {
  const r = prow(TITLE);
  // the row's ⋯ menu (docs/mock/Providers.dc.html "Row menu · 1280 px"): a real menu, keys and all
  const more = r.getByRole("button", { name: "Actions for this provider" });
  // opened from the keyboard, the first item takes focus (a click focuses the list)
  await more.focus();
  await admin.keyboard.press("Enter");
  const menu = admin.getByRole("menu", { name: TITLE });
  await expect(menu.getByRole("menuitem", { name: "Test" })).toBeFocused();
  await admin.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Edit…" })).toBeFocused();
  await admin.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toBeFocused();
  await shot(admin, "a03-row-menu");
  await admin.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Test" }).click();
  await expect(r).toContainText(/answered · [\d.]+ s|\d+ models listed · [\d.]+ s/, {
    timeout: 30_000,
  });
  await shot(admin, "a03-tested");
  await more.click();
  await menu.getByRole("menuitem", { name: "Disable" }).click();
  await expect(r).toContainText("disabled");
  await more.click();
  await menu.getByRole("menuitem", { name: "Enable" }).click();
  await more.click();
  await expect(menu.getByRole("menuitem", { name: "Disable" })).toBeVisible();
  await admin.keyboard.press("Escape");
});

test("a04 make it the assistant in Settings, ask it something, then turn it off", async () => {
  // plan 33: In pipelines holds the silent assistant's jobs; the Assistant tab holds the chat's settings
  await snav()
    .getByRole("link", { name: /^In pipelines/ })
    .click();
  await expect(admin).toHaveURL(/tab=pipelines/);
  await expect(admin.getByRole("region", { name: /^Pipeline steps / })).toHaveCount(1);
  await snav()
    .getByRole("link", { name: /^Assistant/ })
    .click();
  await expect(admin).toHaveURL(/\/settings\?tab=assistant$/);
  const change = admin.getByRole("button", { name: "Change" });
  const form = admin.getByRole("region", { name: "Set up the Model" });
  await expect(change.or(form)).toBeVisible();
  if (await change.isVisible()) await change.click(); // set up before: Change opens the form
  await form.getByRole("radio", { name: new RegExp(TITLE) }).click();
  await expect(form.getByLabel("Model", { exact: true })).toContainText("deepseek-flash");
  await expect(form).toContainText(`Sends to ${TITLE} · no images`);
  await shot(admin, "a04-assistant-form");
  await form.getByRole("button", { name: "Save" }).click();
  // Save turns it on and opens the drawer
  const drawer = admin.getByRole("complementary", { name: "Assistant" });
  await expect(drawer).toBeVisible();
  const model = admin.getByRole("region", { name: "Model" });
  await expect(model).toContainText(TITLE);
  await expect(model).toContainText("deepseek-flash · thinking low");
  await expect(admin.getByRole("switch", { name: "Assistant on" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await shot(admin, "a04-assistant-on");

  const calls = sent("deepseek-flash").length;
  script("deepseek-flash", { content: `Hello from ${TITLE}.` });
  await drawer.getByLabel("Message the assistant").fill("hello");
  await drawer.getByLabel("Message the assistant").press("Enter");
  await expect(drawer.getByText(`Hello from ${TITLE}.`)).toBeVisible({ timeout: 30_000 });
  // it went to the new provider with the thinking the admin picked (Low)
  const last = sent("deepseek-flash").slice(calls).at(-1)?.body as
    Record<string, unknown> | undefined;
  expect(last?.reasoning_effort).toBe("low");
  await shot(admin, "a04-assistant-answered");
  await drawer.getByRole("button", { name: /^Close \(/ }).click();

  await admin.getByRole("switch", { name: "Assistant on" }).click();
  await expect(admin.getByText("Off", { exact: true })).toBeVisible();
  // the Assistant stays in the dock; its drawer says it is off, with Turn on
  await dock(admin).getByRole("button", { name: "Assistant" }).click();
  await expect(drawer.getByText("Off", { exact: true })).toBeVisible(); // G2
  await expect(drawer.getByRole("button", { name: "Turn on" })).toBeVisible();
  await drawer.getByRole("button", { name: /^Close \(/ }).click();
});

test("a05 delete a provider, after changing my mind once", async () => {
  await snav()
    .getByRole("link", { name: /^Providers/ })
    .click();
  const r = prow(TITLE);
  const del = async () => {
    await r.getByRole("button", { name: "Actions for this provider" }).click();
    await admin
      .getByRole("menu", { name: TITLE })
      .getByRole("menuitem", { name: "Delete…" })
      .click();
  };
  await del();
  const dlg = admin.getByRole("dialog", { name: `Delete ${TITLE}?` });
  await expect(dlg).toContainText("Pipelines that use it stop.");
  await shot(admin, "a05-delete-asked");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(r).toHaveCount(1);
  await del();
  await dlg.getByRole("button", { name: "Delete" }).click();
  await expect(r).toHaveCount(0);
});

// ---- users
let person: Creds & { name: string };
let personPage: Page;

test("a06 add a user who signs in and sees only their own work", async ({ browser }) => {
  // someone else already made a take
  const other = await newUser(browser, "admin-other");
  const op = await signedIn(browser, other);
  const s = await (
    await op.request.post("/api/v1/studio/sessions", { data: { title: "Not yours" } })
  ).json();
  const run = await (
    await op.request.post(`/api/v1/studio/sessions/${s.id}/runs`, {
      data: {
        workflow_id: "echo",
        inputs: { "prompt.text": `secret fox ${t}`, "echo.steps": 2, "echo.delay_ms": 50 },
      },
    })
  ).json();
  await expect
    .poll(
      async () => (await (await op.request.get(`/api/v1/studio/runs/${run.id}`)).json()).status,
      { timeout: 60_000 },
    )
    .toBe("succeeded");
  await op.context().close();

  // plan 62 P5: Hub and System live in Settings; Studio › Users
  await dock(admin).getByRole("link", { name: "Settings" }).click();
  await snav()
    .getByRole("link", { name: /^Users/ })
    .click();
  await expect(admin).toHaveURL(/\/settings\?tab=users$/);
  await admin.getByRole("button", { name: "New user" }).click();
  const add = admin.getByRole("dialog", { name: "New user" });
  person = { name: `Rita ${t}`, email: `rita-${t}@example.com`, password: "" };
  await add.getByLabel("Name").fill(person.name);
  await add.getByLabel("Email").fill(person.email);
  await add.getByRole("button", { name: "Generate" }).click();
  person.password = await add.getByLabel("Temporary password").inputValue();
  expect(person.password.length).toBeGreaterThanOrEqual(10);
  await expect(add.getByRole("checkbox", { name: /^User/ })).toBeChecked();
  await add.getByRole("button", { name: "Create user" }).click();
  await expect(admin.getByRole("status")).toHaveText(
    `Added ${person.email}. Share the email and password with them.`,
  );
  const r = row(person.email);
  await expect(r).toContainText(person.name);
  await expect(r).toContainText("Active");
  await expect(r).toContainText("User");
  await shot(admin, "a06-user-added");

  personPage = await signedIn(browser, person);
  // plan 62 P5: a user's Settings is You only; the Assistant is there in every state
  await expect(dock(personPage).getByRole("link", { name: "System" })).toHaveCount(0);
  await expect(dock(personPage).getByRole("link", { name: "Hub" })).toHaveCount(0);
  await expect(dock(personPage).getByRole("button", { name: "Assistant" })).toBeVisible();
  await personPage.goto("/gallery");
  await expect(personPage.getByRole("heading", { name: "Gallery", level: 1 })).toBeVisible();
  await expect(personPage.getByText(`secret fox ${t}`)).toHaveCount(0);
  await shot(personPage, "a06-user-gallery");
  for (const path of ["/system", "/hub", "/admin", "/assistant", "/plugins"]) {
    await personPage.goto(path);
    await expect(personPage.getByRole("heading", { name: "Not found" })).toBeVisible();
  }
});

test("a07 reset a user's password, then disable and enable the account", async ({ browser }) => {
  const r = row(person.email);
  // plan 62 P5 (M12): the row's ⋯ menu
  const more = (item: string) =>
    r
      .getByRole("button", { name: /^More for / })
      .click()
      .then(() => admin.getByRole("menuitem", { name: item }).click());
  await more("Reset password…");
  const dlg = admin.getByRole("dialog", { name: `New password for ${person.name}` });
  const fresh = `Fresh-pass-${t}`;
  await dlg.getByLabel("Temporary password").fill(fresh);
  await dlg.getByRole("button", { name: "Set", exact: true }).click();
  await expect(dlg.getByRole("status")).toContainText(fresh);
  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(dlg).toBeHidden();
  person.password = fresh;
  await shot(admin, "a07-password-reset");

  await more("Disable…");
  await admin
    .getByRole("dialog", { name: `Disable ${person.name}?` })
    .getByRole("button", { name: "Disable" })
    .click();
  await expect(r).toContainText("Disabled");
  const p = await (await browser.newContext()).newPage();
  await p.goto("/signin");
  await p.getByLabel("Email").fill(person.email);
  await p.getByLabel("Password").fill(fresh);
  await p.getByRole("button", { name: "Sign in" }).click();
  const err = p.getByRole("alert").filter({ hasText: /\w/ });
  await expect(err).toBeVisible();
  await expect(p.locator("#form-error")).toHaveText("This account is off. Ask your admin.");
  await shot(p, "a07-disabled-signin");

  await more("Enable");
  await expect(r).toContainText("Active");
  await signIn(p, person);
  await p.context().close();
});

test("a08 an API key made on the server shows up, and revoking it shuts it out", async () => {
  const out = execFileSync("docker", [
    "exec",
    `${PROJECT}-auth-1`,
    "/app/auth",
    "apikey",
    `e2e-${t}`,
  ]).toString();
  const key = out.match(/helm_[A-Za-z0-9_-]{43}/)?.[0];
  expect(key, "the command prints the key").toBeTruthy();
  const token = (await admin.context().cookies()).find((c) => c.value.startsWith("eyJ"))?.value;
  const me = () =>
    admin.request.get("/auth/me", {
      headers: { "X-API-Key": key!, Authorization: `Bearer ${token}` },
    });
  expect((await me()).status()).toBe(200);

  await admin.goto("/settings?tab=keys");
  const r = row(`e2e-${t}`);
  await expect(r).toContainText(key!.slice(0, 12) + "…");
  expect(await admin.content()).not.toContain(key!);
  await shot(admin, "a08-key-listed");
  apiKeyId =
    (await (await admin.request.get("/api/auth/admin/apikeys")).json()).api_keys?.find(
      (k: { client: string }) => k.client === `e2e-${t}`,
    )?.id ?? "";

  await r.getByRole("button", { name: /^More for / }).click();
  await admin.getByRole("menuitem", { name: "Revoke…" }).click();
  const dlg = admin.getByRole("dialog", { name: `Revoke e2e-${t}?` });
  await expect(dlg).toContainText(`${key!.slice(0, 12)}… stops within a minute`);
  await dlg.getByRole("button", { name: "Revoke" }).click();
  // plan 62 P5 (S10): a revoked key moves under Revoked
  await expect(r).toHaveCount(0);
  await admin.getByRole("tab", { name: /^Revoked/ }).click();
  await expect(r).toHaveCount(1);
  await r.getByRole("button", { name: /^More for / }).click();
  await expect(admin.getByRole("menuitem", { name: "Revoke…" })).toHaveCount(0);
  await admin.keyboard.press("Escape");
  await shot(admin, "a08-key-revoked");
  await expect
    .poll(async () => (await me()).status(), { timeout: 75_000, intervals: [5_000] })
    .toBe(401);
});

test("a09 check the hosts", async () => {
  await admin.goto("/settings?tab=hosts");
  const card = admin.getByRole("region", { name: /^fake / });
  await expect(card).toBeVisible();
  await expect(card.getByRole("meter", { name: "Memory used" })).toBeVisible();
  // plan 62 P5 (S8, M14): no side panel; Settings… opens the host's dialog
  await card.getByRole("button", { name: "Settings…" }).click();
  const side = admin.getByRole("dialog", { name: "fake · Settings" });
  await expect(side.getByRole("button", { name: "Keep warm" })).toBeVisible();
  await expect(side.getByRole("group", { name: "Memory budget" })).toBeVisible();
  await shot(admin, "a09-hosts");
});

test("a10 download a model to a host, then delete it again", async () => {
  test.setTimeout(240_000);
  await admin.goto("/models");
  const echo = admin.getByRole("region", { name: "Echo (fake)" });
  await echo.getByRole("button", { name: "Plus", exact: true }).click();
  const side = admin.getByRole("complementary", { name: "Selected model" });
  await expect(side.getByRole("heading", { name: "Echo (fake) · Plus" })).toBeVisible();
  const before = await side.textContent();
  expect(before, "Plus starts missing on the fake host").toMatch(/fake · missing/);
  await side.getByRole("button", { name: "Download", exact: true }).click();
  const dlg = admin.getByRole("dialog", { name: "Download Echo (fake) · Plus" });
  await expect(dlg).toBeVisible();
  await shot(admin, "a10-download-dialog");
  for (const box of await dlg.getByRole("checkbox").all()) await box.check(); // a licence to accept, if any
  await dlg.getByRole("button", { name: /^Download/ }).click();
  await expect(side.getByRole("status")).toContainText("Download queued on fake.");
  await expect(side).toContainText(/fake · present/, { timeout: 180_000 });
  await shot(admin, "a10-downloaded");
  await side.getByRole("button", { name: "Delete…" }).click();
  const del = admin.getByRole("dialog", { name: "Delete Echo (fake) · Plus from fake?" });
  await del.getByRole("button", { name: /^Delete/ }).click();
  await expect(side).toContainText(/fake · missing/, { timeout: 120_000 });
});

test("a10b model folders: add the fake host's second folder, see it in the Folders menu, remove it again", async () => {
  test.setTimeout(120_000);
  await admin.goto("/models");
  await admin.getByLabel("Host", { exact: true }).selectOption("fake");
  // plan 62 M8: the header's Folders chip; its menu lists the folders and Edit…
  const chip = admin.getByRole("button", { name: "Folders on fake" });
  await expect(chip).toContainText("Folders 1");
  await chip.click();
  await admin.getByRole("menuitem", { name: "Edit…" }).click();
  const dlg = admin.getByRole("dialog", { name: "Edit folders · fake" });
  await dlg.getByRole("textbox", { name: "Folder path" }).fill("/models2");
  await dlg.getByRole("button", { name: "Add" }).click();
  await expect(dlg.getByRole("listitem")).toHaveCount(2);
  await shot(admin, "a10b-edit-folders");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(dlg).toBeHidden();
  // the runner applies the list and reports both (the 15 s poll)
  await expect(chip).toContainText("Folders 2", { timeout: 60_000 });
  await chip.click();
  await shot(admin, "a10b-two-folders");
  await admin.getByRole("menuitem", { name: /^2 · / }).click();
  await admin.getByRole("menuitem", { name: "Remove…" }).click();
  await admin
    .getByRole("dialog", { name: /^Remove .* from the list\?$/ })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(chip).toContainText("Folders 1", { timeout: 60_000 });
});

test("a11 a user changes their password, signs out and back in", async () => {
  const p = personPage;
  // a07 reset the password and disabled the account, which signed this tab out: sign in with the new one
  await signIn(p, person);
  await p.goto("/settings");
  const acct = p.getByRole("region", { name: "Account" });
  await expect(acct).toContainText(person.name);
  await expect(acct).toContainText(person.email);
  await expect(acct).toContainText("user");
  // plan 62 P5 (S11, M17): the password is a dialog
  await acct.getByRole("button", { name: "Change…" }).click();
  const pw = p.getByRole("dialog", { name: "Change password" });
  await pw.getByLabel("Current").fill("not my password 1");
  await pw.getByLabel("New").fill("short");
  await pw.getByLabel("Confirm").fill("short");
  await pw.getByRole("button", { name: "Change", exact: true }).click();
  await expect(pw).toContainText("At least 10 characters");
  const next = `Brand-new-${t}-pass`;
  await pw.getByLabel("New").fill(next);
  await pw.getByLabel("Confirm").fill(next);
  await pw.getByRole("button", { name: "Change", exact: true }).click();
  await expect(pw).toContainText("Current password is incorrect.");
  await shot(p, "a11-wrong-current");
  await pw.getByLabel("Current").fill(person.password);
  await pw.getByLabel("New").fill(next);
  await pw.getByLabel("Confirm").fill(next);
  await pw.getByRole("button", { name: "Change", exact: true }).click();
  await expect(acct.getByRole("status")).toContainText("Changed · other sessions signed out");
  await shot(p, "a11-changed");

  await p.getByRole("button", { name: "Sign out" }).click();
  await expect(p).toHaveURL(/\/signin|\/welcome|\/$/);
  await p.goto("/signin");
  await p.getByLabel("Email").fill(person.email);
  await p.getByLabel("Password").fill(person.password);
  await p.getByRole("button", { name: "Sign in" }).click();
  const err = p.getByRole("alert").filter({ hasText: /\w/ });
  await expect(err).toBeVisible();
  await expect(p.locator("#form-error")).toHaveText("Wrong email or password");
  await shot(p, "a11-old-password");
  person.password = next;
  await signIn(p, person);
  await expect(p).not.toHaveURL(/signin/);
  await p.context().close();
});

test("a12 a visitor lands, goes to sign in, and gets plain errors", async ({ browser }) => {
  const p = await (await browser.newContext()).newPage();
  await p.goto("/");
  await expect(p.getByRole("link", { name: /Sign in/ }).first()).toBeVisible();
  await shot(p, "a12-landing");
  await p
    .getByRole("link", { name: /Sign in/ })
    .first()
    .click();
  await expect(p).toHaveURL(/\/signin/);
  await p.getByRole("button", { name: "Sign in" }).click();
  await expect(p.getByLabel("Email")).toBeFocused(); // the browser's own required check, or ours
  await p.getByLabel("Email").fill(ADMIN.email);
  await p.getByLabel("Password").fill("not the password 1");
  await p.getByRole("button", { name: "Sign in" }).click();
  const err = p.getByRole("alert").filter({ hasText: /\w/ });
  await expect(err).toBeVisible();
  await expect(p.locator("#form-error")).toHaveText("Wrong email or password");
  await expect(p.getByLabel("Email")).toHaveValue(ADMIN.email);
  await shot(p, "a12-wrong-password");
  await p.context().close();
});
