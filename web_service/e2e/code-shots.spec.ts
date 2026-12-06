// Code shots in Create (plan 59 phase 3; docs/mock/CodeShots.dc.html frames 1-4) on the test stack: the fake
// echo-code renders, the Assistant's model on the fake server writes (scripted with `when`, so no other spec's turns
// are taken). A fresh user picks Video › Code, a style, its text and size; Generate holds at the stills (Stills first),
// a Fix runs a round and waits again, Render makes the take with Made with and the Code mark. Screenshots of each
// frame go to E2E_SHOTS (default test-results/code-shots).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN, newUser, signIn, type Creds } from "./users";
import { fake } from "./fake";

test.describe.configure({ mode: "serial" });

const SHOTS = process.env.E2E_SHOTS ?? "test-results/code-shots";
mkdirSync(SHOTS, { recursive: true });
const hex = randomUUID().slice(0, 8);
const MODEL = `code-${hex}`;
const PROV = `srv-${MODEL}`;
const TOKEN = `shot-${hex}`;
const SERVER = {
  kind: "server",
  title: "Fake server",
  base_url: "http://fake-openai:8000/v1",
  host: "fake",
  memory_gb: 0.5,
  timeout_s: 30,
};

let user: Creds;
let adminCtx: BrowserContext;
let admin: Page;
let ctx: BrowserContext;
let page: Page;
let snapshot: Record<string, unknown> | null = null;

const put = async (p: Page, path: string, data: unknown) => {
  const r = await p.request.put(`/api${path}`, { data });
  expect(r.ok(), `PUT ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
};
/** The writer's next turns, taken only by this shot (its prompt carries TOKEN). */
const turns = (...tools: string[]) =>
  fake("POST", "/__script", {
    [MODEL]: tools.map((tool) => ({ tool_calls: [{ tool, args: {} }], when: TOKEN })),
  });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  user = await newUser(browser, "code");
  adminCtx = await browser.newContext();
  admin = await adminCtx.newPage();
  await signIn(admin, ADMIN);
  const r = await admin.request.get("/api/v1/studio/admin/assistant");
  snapshot = await r.json();
  await put(admin, `/v1/studio/admin/providers/${PROV}`, { ...SERVER, models: [MODEL] });
  await put(admin, "/v1/studio/admin/assistant", { enabled: true, provider: PROV, model: null });
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  await signIn(page, user);
});

test.afterAll(async () => {
  try {
    const s = snapshot as {
      enabled?: boolean;
      provider?: string | null;
      model?: string | null;
    } | null;
    const back = s?.enabled
      ? { enabled: true, provider: s.provider, model: s.model }
      : { enabled: false };
    await admin.request.put("/api/v1/studio/admin/assistant", { data: back });
    await admin.request.delete(`/api/v1/studio/admin/providers/${PROV}`);
  } finally {
    await ctx?.close();
    await adminCtx?.close();
  }
});

test("Create › Code: style, text, stills, fix, render, Made with", async () => {
  test.setTimeout(240_000);
  await page.goto("/");
  await page.getByRole("tab", { name: "Video" }).click();
  await page.getByRole("button", { name: /Change workflow/ }).click();
  await page.getByRole("menuitemradio", { name: "Code (fake)" }).click();
  // frame 1: the style tiles, its options and text, the chips and the cost on the key
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  if (!(await inspector.isVisible()))
    await page.getByRole("button", { name: "All settings" }).click();
  await expect(inspector.getByRole("button", { name: "Cutline" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: /Change workflow/ })).toContainText(
    "Code · Cutline",
  );
  await inspector.getByLabel("Title").fill("North Pier");
  await inspector.getByRole("button", { name: "Add credit" }).click();
  await inspector.getByLabel("Credits 1, role").fill("Directed by");
  await inspector.getByLabel("Credits 1, name").fill("Mara Okafor");
  await inspector.getByRole("button", { name: /Palette/ }).click();
  await inspector.getByRole("button", { name: "Lagoon" }).click();
  const composer = page.getByRole("form", { name: "Composer" });
  await composer.getByLabel("Prompt").fill(`Opening titles for a harbour thriller ${TOKEN}`);
  // the cost of a 20 min 4K 60 fps shot: the render time on the key (owner: "Keep render time")
  await composer.getByRole("button", { name: "1920 × 1080" }).click();
  await page.getByRole("button", { name: "3840 × 2160" }).click();
  await composer.getByRole("button", { name: "24 fps" }).click();
  await page.getByRole("button", { name: "60", exact: true }).click();
  await composer.getByRole("button", { name: "10 s" }).click();
  await page.getByRole("button", { name: "20 min" }).click();
  const key = composer.getByRole("button", { name: /Generate/ });
  await expect(key).toContainText(/render ≈ .* tokens/);
  await expect(composer.getByRole("switch", { name: "Stills first" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.screenshot({ path: `${SHOTS}/1-create-code-20min-4k.png` });
  // a short shot: the whole time; Stills first on by the toggle (off by default at 2 s on a 2D style)
  await composer.getByRole("button", { name: "3840 × 2160" }).click();
  await page.getByRole("button", { name: "1280 × 720" }).click();
  await composer.getByRole("button", { name: "60 fps" }).click();
  await page.getByRole("button", { name: "24", exact: true }).click();
  await composer.getByRole("button", { name: "20 min" }).click();
  await page.getByRole("button", { name: "5 s", exact: true }).click();
  await expect(composer.getByRole("switch", { name: "Stills first" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await composer.getByRole("switch", { name: "Stills first" }).click();
  await expect(key).toContainText(/^Generate≈ .* tokens$/);
  await page.screenshot({ path: `${SHOTS}/1-create-code.png` });

  // frames 2-3: Generate; the writer finishes, the run waits at its stills
  turns("finish", "finish");
  await key.click();
  const steps = page.getByRole("group", { name: "Run progress" });
  await expect(steps).toContainText("Preview · waiting", { timeout: 120_000 });
  const stills = page.getByRole("group", { name: "Stills", exact: true });
  await expect(stills.getByRole("button")).toHaveCount(6);
  await stills.getByRole("button").nth(2).click();
  await expect(page.getByText(/^Still · /)).toBeVisible();
  // the Render key's time: the shot's own plan (its size, fps and length), 0 tokens
  const wait = page.getByRole("group", { name: "Stills first" });
  await expect(wait.getByRole("button", { name: /Render/ })).toContainText(/≈ .* · 0 tokens/);
  await page.screenshot({ path: `${SHOTS}/3-stills-first.png` });

  // a Fix round: the writer goes again, then waits on the Fixing chip
  await wait.getByLabel("Change").fill("Hold each name one beat longer");
  await wait.getByRole("button", { name: /Fix/ }).click();
  await expect(steps).toContainText("Fixing · waiting", { timeout: 120_000 });
  await page.screenshot({ path: `${SHOTS}/3b-fixing-waiting.png` });

  // frame 4: Render; the take with the Code mark and Made with
  await wait.getByRole("button", { name: /Render/ }).click();
  const made = inspector.getByRole("region", { name: "Made with" });
  await expect(made).toBeVisible({ timeout: 120_000 });
  await expect(made).toContainText("Cutline · 1.0.0");
  await expect(steps).toContainText(/Fixing\s*1 \/ 3/);
  await expect(made).toContainText("1280 × 720");
  await expect(page.locator(".cs-cm").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/4-done.png` });
});
