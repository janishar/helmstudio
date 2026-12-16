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
const SHOT_EDIT = {
  path: "index.html",
  edits: [{ find: "</body>", replace: "<!-- the shot -->\n</body>" }],
};
/** The writer's next turns, taken only by this shot (its prompt carries TOKEN). */
const turns = (...tools: string[]) =>
  fake("POST", "/__script", {
    // a finish changes the page first: the writer's starter guard fails a shot left as the style's starter
    // (contract_tests finish())
    [MODEL]: tools.map((tool) => ({
      tool_calls: [
        ...(tool === "finish" ? [{ tool: "edit_file", args: SHOT_EDIT }] : []),
        { tool, args: {} },
      ],
      when: TOKEN,
    })),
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
  // alpha.11 row 18: the quick thumbs (the Style card is "Style: Cutline")
  await expect(inspector.getByRole("button", { name: "Cutline", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // CD14: the workflow ▾ names the workflow; the style is the Inspector's
  await expect(inspector.getByRole("button", { name: "Style: Cutline" })).toBeVisible();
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
  await expect(key).toContainText(/render ≈ /);
  await expect(composer.getByRole("button", { name: "Stills first" })).toHaveAttribute(
    "aria-pressed",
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
  await expect(composer.getByRole("button", { name: "Stills first" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await composer.getByRole("button", { name: "Stills first" }).click();
  await expect(key).toContainText(/^Generate≈ .* · \d+k$/);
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
  // CD14: one line, style · tokens · render time · host
  await expect(made).toContainText(/^Made withCutline · \d+k · /);
  await expect(steps).toContainText(/Fixing\s*1 \/ 3/);
  await expect(page.locator(".cs-cm").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/4-done.png` });
});

// plan 59 phase 4 (frames 4-5): the take's menu, Edit with a change, Re-render at another fps, the Gallery's Made with,
// and a shot out of tokens fixed from the page it kept
test("Edit: the take menu, Edit, Re-render, the Gallery, Fix", async () => {
  test.setTimeout(300_000);
  const tiles = page.getByRole("button", { name: /^Take, / });
  await expect(tiles).toHaveCount(1);
  await tiles.first().click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Download code" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Re-render…" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/4-menu.png` });
  await menu.getByRole("menuitem", { name: "Edit code shot…" }).click();

  // frame 5: Change, the options, its text, size, fps and length; the cost on the key
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("Title")).toHaveValue("North Pier");
  await expect(dlg.getByLabel("Credits 1, name")).toHaveValue("Mara Okafor");
  // TakeDialogs G18: Size and fps as chips, each a menu of its picks
  await expect(dlg.getByRole("button", { name: /^Size 720p/ })).toBeVisible();
  await expect(dlg.getByRole("button", { name: /Re-render/ })).toContainText("0 tokens");
  await dlg.getByLabel("Change").fill("End on a black card");
  const key = dlg.getByRole("button", { name: /^Edit/ });
  await expect(key).toContainText(/≈ .* tokens/);
  await page.screenshot({ path: `${SHOTS}/5-edit.png` });
  turns("finish");
  await key.click();
  await expect(dlg).toBeHidden();
  await expect(tiles).toHaveCount(2, { timeout: 150_000 });

  // Re-render… at 30 fps: no Change, 0 tokens
  await tiles.first().click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Re-render…" }).click();
  await expect(dlg.getByLabel("Change")).toHaveCount(0);
  await dlg.getByRole("button", { name: /^fps 24/ }).click();
  await page.getByRole("menuitemcheckbox", { name: /^30\b/ }).click();
  await expect(dlg.getByRole("button", { name: /^fps 30/ })).toBeVisible();
  const again = dlg.getByRole("button", { name: /Re-render/ });
  await expect(again).toContainText("0 tokens");
  await page.screenshot({ path: `${SHOTS}/5b-rerender.png` });
  await again.click();
  await expect(tiles).toHaveCount(3, { timeout: 150_000 });
  const made = page
    .getByRole("complementary", { name: "Inspector" })
    .getByRole("region", { name: "Made with" });
  await expect(made).toBeVisible();

  // the Gallery: Made with's code rows and Edit… and Code
  await page.goto("/gallery");
  await page.getByRole("listitem").first().click();
  const detail = page.locator("#made-with");
  await expect(detail).toContainText("Cutline · 1.1.0");
  await expect(detail.getByRole("button", { name: /Edit…/ })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/6-gallery.png` });

  // a shot out of tokens keeps its page: Fix makes a new shot from it
  await page.goto("/");
  fake("POST", "/__script", {
    // the page changed first (a page still the starter is never kept, alpha.11 row 40), then the budget spent
    [MODEL]: [
      { tool_calls: [{ tool: "edit_file", args: SHOT_EDIT }], when: TOKEN },
      { tool_calls: [{ tool: "check", args: {} }], usage: { prompt_tokens: 400000 }, when: TOKEN },
      { tool_calls: [{ tool: "finish", args: {} }], when: TOKEN },
    ],
  });
  const composer = page.getByRole("form", { name: "Composer" });
  await composer.getByLabel("Prompt").fill(`A long end roll ${TOKEN}`);
  await composer.getByRole("button", { name: /Generate|Add to queue/ }).click();
  const fix = page.getByRole("group", { name: "Fix" });
  await expect(fix).toBeVisible({ timeout: 120_000 });
  // frame 7: the run's error as is, no Show details
  await expect(
    page.getByRole("alert").getByText("Token budget spent", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Show details" })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/7-fix.png` });
  await fix.getByLabel("Change").fill("Fewer names");
  await fix.getByRole("button", { name: "Fix" }).click();
  await expect(fix).toBeHidden({ timeout: 30_000 });
});

// plan 59 phase 5 (frame 6): Settings › Plugins lists the style packs (the built-in one on; yours from the test
// ~/.helm/plugins off; a broken .zip faded), a pack's menu and aside with its styles; Create shows the five styles
test("Style packs: the Plugins rows, menu and aside; five styles in Create", async () => {
  test.setTimeout(120_000);
  await admin.setViewportSize({ width: 1440, height: 900 });
  await admin.goto("/settings?tab=plugins");
  const row = (title: string) =>
    admin
      .getByRole("list", { name: "Plugins" })
      .getByRole("listitem")
      .filter({ has: admin.getByRole("button", { name: title, exact: true }) });
  // alpha.12 row 31: a row is its title, kind, state and description; the pack's facts are in its aside
  await expect(row("Code styles")).toContainText("On");
  await expect(row("Fake styles")).toContainText("Off");
  await expect(row("bad-styles")).toContainText("Can't be read");
  await row("Code styles").getByRole("button", { name: "Code styles", exact: true }).click();
  const aside = admin.getByRole("complementary", { name: "Plugin: Code styles" });
  await expect(aside).toContainText("17 styles");
  await expect(aside).toContainText("Version1.1.0");
  await expect(aside).toContainText("LicenceApache-2.0");
  await expect(aside).toContainText("Folderplugins/code-styles");
  await expect(aside.getByLabel("Styles").locator("img")).toHaveCount(17);
  await expect(aside.getByRole("switch", { name: "Enabled" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await admin.screenshot({ path: `${SHOTS}/p5-plugins.png` });
  await row("Fake styles").click({ button: "right" });
  await expect(admin.getByRole("menu").getByRole("menuitem")).toHaveText(["Enable", "Remove…"]);
  await admin.screenshot({ path: `${SHOTS}/p5-pack-menu.png` });
  await admin.keyboard.press("Escape");
  await row("Fake styles").getByRole("button", { name: "Fake styles", exact: true }).click();
  await expect(admin.getByRole("complementary", { name: "Plugin: Fake styles" })).toContainText(
    "yours",
    { ignoreCase: true },
  );
  await admin.screenshot({ path: `${SHOTS}/p5-plugins-yours.png` });

  // Create: the five built-in styles; a 3D style turns Stills first on
  await page.goto("/");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  if (!(await inspector.isVisible()))
    await page.getByRole("button", { name: "All settings" }).click();
  for (const name of ["Cutline", "Brushtale", "Hand Crank", "Foldstage", "Tabletop"])
    await expect(inspector.getByRole("button", { name, exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: "Tabletop", exact: true }).click();
  const composer = page.getByRole("form", { name: "Composer" });
  await expect(composer.getByRole("button", { name: "Stills first" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.screenshot({ path: `${SHOTS}/p5-create-styles.png` });
});

// plan 59 phase 6: the Sound chip (Off · Music · Music + effects); the shot waits at its Sound step for the chained
// music and effect runs (the fake host's), then renders with them; Made with says Sound; Edit's chip starts there
test("Sound: the chip, the Sound step, Made with and Edit", async () => {
  test.setTimeout(300_000);
  await page.goto("/");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  if (!(await inspector.isVisible()))
    await page.getByRole("button", { name: "All settings" }).click();
  await inspector.getByRole("button", { name: "Cutline", exact: true }).click();
  const composer = page.getByRole("form", { name: "Composer" });
  await composer.getByLabel("Prompt").fill(`Titles with a caper band ${TOKEN}`);
  const chip = composer.getByRole("button", { name: "No sound" });
  await chip.click();
  const pop = page.getByRole("dialog", { name: "Sound" });
  await expect(pop.getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: `${SHOTS}/p6-sound-chip.png` });
  await pop.getByRole("button", { name: "Music + effects" }).click();
  await expect(composer.getByRole("button", { name: "Music + effects" })).toBeVisible();
  const stills = composer.getByRole("button", { name: "Stills first" });
  if ((await stills.getAttribute("aria-pressed")) === "true") await stills.click();
  const key = composer.getByRole("button", { name: /Generate|Add to queue/ });
  await expect(key).toContainText(/≈ /);
  await page.screenshot({ path: `${SHOTS}/p6-create-sound.png` });
  turns("finish");
  await key.click();
  const steps = page.getByRole("group", { name: "Run progress" });
  await expect(steps).toContainText("Sound", { timeout: 120_000 });
  await page.screenshot({ path: `${SHOTS}/p6-sound-step.png` });
  const made = inspector.getByRole("region", { name: "Made with" });
  await expect(made).toBeVisible({ timeout: 150_000 });
  await page.screenshot({ path: `${SHOTS}/p6-done.png` });

  // Edit: its Sound chip starts at the take's
  const tiles = page.getByRole("button", { name: /^Take, / });
  await tiles.first().click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Re-render…" }).click();
  const dlg = page
    .getByRole("dialog")
    .filter({ has: page.getByRole("heading", { name: /Re-render/ }) });
  await expect(dlg.getByRole("button", { name: "Music + effects" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/p6-edit-sound.png` });
  await page.keyboard.press("Escape");
});
