// The code-shot style picker (alpha.11 row 18; docs/mock/CodeShotStyles.dc.html frames 1-5) on the test stack. A fresh
// user's first code shot (made through the API, the fake writer scripted) puts its style in Recent; then the Style
// card and quick thumbs, the browser (Recent, then each pack; the ringed tile's loop), search, 2D/3D, the arrows and
// ↵, the right-click menu and Esc's order (menu, then search, then close). An admin also sees the off and unreadable
// packs and + Styles, and Pack › Disable on the chosen style's pack leaves "Style is off". Screenshots go to E2E_SHOTS
// (default test-results/style-picker).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN, newUser, signIn } from "./users";
import { fake } from "./fake";

test.describe.configure({ mode: "serial" });

const SHOTS = process.env.E2E_SHOTS ?? "test-results/style-picker";
mkdirSync(SHOTS, { recursive: true });
const hex = randomUUID().slice(0, 8);
const MODEL = `pick-${hex}`;
const PROV = `srv-${MODEL}`;
const TOKEN = `pick-${hex}`;

let adminCtx: BrowserContext;
let admin: Page;
let ctx: BrowserContext;
let page: Page;
let snapshot: { enabled?: boolean; provider?: string | null; model?: string | null } | null = null;

const put = async (p: Page, path: string, data: unknown) => {
  const r = await p.request.put(`/api${path}`, { data });
  expect(r.ok(), `PUT ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
};

/** Create › Video › Code, the Inspector open. */
async function openCode(p: Page) {
  await p.goto("/");
  await p.getByRole("tab", { name: "Video" }).click();
  await p.getByRole("button", { name: /Change workflow/ }).click();
  await p.getByRole("menuitemradio", { name: "Code (fake)" }).click();
  const inspector = p.getByRole("complementary", { name: "Inspector" });
  if (!(await inspector.isVisible())) await p.getByRole("button", { name: "All settings" }).click();
  await expect(inspector.getByRole("button", { name: /^Style: / })).toBeVisible();
  return inspector;
}
const ringed = (p: Page) => p.getByRole("dialog", { name: "Styles" }).locator(".cs-st.rg b");

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const user = await newUser(browser, "picker");
  adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  admin = await adminCtx.newPage();
  await signIn(admin, ADMIN);
  snapshot = await (await admin.request.get("/api/v1/studio/admin/assistant")).json();
  await put(admin, `/v1/studio/admin/providers/${PROV}`, {
    kind: "server",
    title: "Fake server",
    base_url: "http://fake-openai:8000/v1",
    host: "fake",
    memory_gb: 0.5,
    timeout_s: 30,
    models: [MODEL],
  });
  await put(admin, "/v1/studio/admin/assistant", { enabled: true, provider: PROV, model: null });
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  await signIn(page, user);
  // the user's first code shot, Brushtale: Recent's one style
  fake("POST", "/__script", {
    // the finish changes the page first: the writer's starter guard fails a shot left as the style's starter
    [MODEL]: [
      [{ tool: "check", args: {} }],
      [
        {
          tool: "edit_file",
          args: {
            path: "index.html",
            edits: [{ find: "</body>", replace: "<!-- the shot -->\n</body>" }],
          },
        },
        { tool: "finish", args: {} },
      ],
    ].map((tool_calls) => ({ tool_calls, when: TOKEN })),
  });
  const r = await page.request.post("/api/v1/studio/code/shots", {
    data: {
      style: "code-styles/brushtale",
      prompt: `A legend in ink ${TOKEN}`,
      texts: { title: "River" },
      stills_first: false,
      width: 1280,
      height: 720,
      length_s: 2,
    },
  });
  expect(r.status(), await r.text()).toBe(202);
  const run = await r.json();
  await expect
    .poll(
      async () => (await (await page.request.get(`/api/v1/studio/runs/${run.id}`)).json()).status,
      {
        timeout: 180_000,
      },
    )
    .toBe("succeeded");
});

test.afterAll(async () => {
  try {
    await admin.request.put("/api/v1/studio/admin/plugins/fake-styles", {
      data: { enabled: false },
    });
    const back = snapshot?.enabled
      ? { enabled: true, provider: snapshot.provider, model: snapshot.model }
      : { enabled: false };
    await admin.request.put("/api/v1/studio/admin/assistant", { data: back });
    await admin.request.delete(`/api/v1/studio/admin/providers/${PROV}`);
  } finally {
    await ctx?.close();
    await adminCtx?.close();
  }
});

test("the Style card, the browser, search, 2D/3D, arrows and ↵, the menu, Esc", async () => {
  const inspector = await openCode(page);
  // frame 1: the card (the first style) and the quick thumbs: chosen, then recent, then the list
  const card = inspector.getByRole("button", { name: "Style: Cutline" });
  await expect(card).toContainText("Titles, openings, credits");
  await expect(inspector.locator(".cs-qr .q")).toHaveCount(5);
  await expect(inspector.locator(".cs-qr .q").nth(1)).toHaveAttribute("aria-label", "Brushtale");
  await expect(inspector.getByRole("button", { name: "All 17" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/1-inspector.png` });

  // frame 2: Recent, then the built-in pack; ringed and focused on the chosen style, its loop playing
  await card.click();
  const dlg = page.getByRole("dialog", { name: "Styles" });
  await expect(dlg.getByRole("heading", { level: 3 })).toHaveText([
    "Recent1",
    "helmstudio · 1.1.017",
  ]);
  await expect(ringed(page)).toHaveText("Cutline");
  await expect(dlg.locator(".cs-st.rg")).toBeFocused();
  await expect(dlg.locator(".cs-st.rg img")).toHaveAttribute("src", /loop/);
  await page.waitForTimeout(1200); // the loop and its bar run
  await page.screenshot({ path: `${SHOTS}/2-browser.png` });

  // frame 3: / to search; Recent hidden, the first result ringed, hits marked
  await page.keyboard.press("/");
  const field = dlg.getByRole("searchbox", { name: "Search styles" });
  await expect(field).toBeFocused();
  await page.keyboard.type("silent");
  await expect(dlg.getByRole("heading", { level: 3 })).toHaveText(["helmstudio · 1.1.01"]);
  await expect(ringed(page)).toHaveText("Hand Crank");
  await expect(dlg.locator("mark").first()).toHaveText(/silent/i);
  await page.keyboard.press("Enter"); // never uses from the search field
  await expect(dlg).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/3-search.png` });
  await page.keyboard.press("Escape"); // the field clears
  await expect(field).toHaveValue("");
  await expect(dlg).toBeVisible();

  // ↓ from search, no filter: the first tile (Recent's Brushtale), not the chosen one
  await field.click();
  await page.keyboard.press("ArrowDown");
  await expect(dlg.locator(".cs-st.rg")).toBeFocused();
  await expect(ringed(page)).toHaveText("Brushtale");
  // 3D: ↓ from search rings the first tile; → moves; ↵ uses it and closes, focus back on the card
  await dlg.getByRole("button", { name: "3D", exact: true }).click();
  await expect(dlg.getByRole("heading", { level: 3 })).toHaveText(["helmstudio · 1.1.05"]);
  await page.screenshot({ path: `${SHOTS}/3-3d.png` });
  await field.click();
  await page.keyboard.press("ArrowDown");
  await expect(dlg.locator(".cs-st.rg")).toBeFocused();
  await expect(ringed(page)).toHaveText("Foldstage");
  await page.keyboard.press("ArrowRight");
  await expect(ringed(page)).toHaveText("Tabletop");
  await page.keyboard.press("Enter");
  await expect(dlg).toBeHidden();
  const tabletop = inspector.getByRole("button", { name: "Style: Tabletop" });
  await expect(tabletop).toBeFocused();

  // frame 4: All opens it again; Esc: the menu, then the search, then the browser
  await inspector.getByRole("button", { name: "All 17" }).click();
  await page.keyboard.press("/");
  await page.keyboard.type("crank");
  await page.keyboard.press("ArrowDown");
  await expect(ringed(page)).toHaveText("Hand Crank");
  await dlg.locator(".cs-st.rg").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Hand Crank" });
  await expect(menu).toContainText("Use↵Open guide");
  await page.screenshot({ path: `${SHOTS}/4-menu.png` });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(field).toHaveValue("crank");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("");
  await expect(dlg).toBeVisible();
  // Open guide from the menu: the style's GUIDE.md
  await dlg.locator(".cs-st", { hasText: "Hand Crank" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open guide" }).click();
  const guide = page.getByRole("dialog", { name: "Hand Crank" });
  await expect(guide.locator(".cs-gd")).toContainText("#");
  await page.screenshot({ path: `${SHOTS}/4-guide.png` });
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(dlg).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(tabletop).toBeFocused();
  // nothing matches: Clear
  await tabletop.click();
  await page.keyboard.press("/");
  await page.keyboard.type("underwater");
  await expect(dlg.getByText("No styles match.")).toBeVisible();
  await expect(dlg.locator(".sfh")).toHaveCount(0); // no count in the field (frame 3)
  await page.screenshot({ path: `${SHOTS}/3-none.png` });
  await dlg.getByText("Clear search").click();
  await expect(dlg.getByRole("heading", { level: 3 })).toHaveCount(2);
  await page.keyboard.press("Escape");
});

test("an admin: off and unreadable packs, + Styles, Pack ›, and a chosen style turned off", async () => {
  const inspector = await openCode(admin);
  await inspector.getByRole("button", { name: /^All / }).click();
  const dlg = admin.getByRole("dialog", { name: "Styles" });
  await expect(dlg.getByRole("heading", { level: 3 })).toContainText(["Fake styles · 0.1.0off1"]);
  await expect(dlg.getByText("can't read")).toBeVisible();
  await expect(dlg.getByTitle("Settings › Plugins")).toContainText("+ Styles");
  // scrolled first: a scroll closes an open menu
  await dlg.locator(".pane").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await dlg.getByTitle("Pack is off").click({ button: "right", force: true }); // aria-disabled: not usable, its menu still opens
  await admin.getByRole("menuitem", { name: "Pack" }).click();
  await expect(admin.getByRole("menuitem", { name: "Enable" })).toBeVisible();
  await admin.screenshot({ path: `${SHOTS}/4-admin.png` });
  // Enable from the menu: Paper is usable; pick it, then Disable its pack from the card's menu
  await admin.getByRole("menuitem", { name: "Enable" }).click();
  const paper = dlg.locator(".cs-st:not(.off)", { hasText: "Paper" });
  await expect(paper).toBeVisible();
  await paper.click();
  await expect(dlg).toBeHidden();
  const card = inspector.getByRole("button", { name: "Style: Paper" });
  await card.click({ button: "right" });
  await admin.getByRole("menuitem", { name: "Pack" }).click();
  await admin.getByRole("menuitem", { name: "Disable" }).click();
  // frame 5: the card faded, Style is off with Plugins, the key says so
  await expect(inspector.getByRole("alert")).toContainText("Style is off");
  await expect(card).toHaveClass(/gone/);
  await expect(admin.getByRole("form", { name: "Composer" })).toContainText("Style is off");
  await admin.screenshot({ path: `${SHOTS}/5-style-off.png` });
});
