// Code shots in Magic (plan 60 phases 2-3, API 1.138; docs/mock/MagicCodeShots.dc.html frames 1-5) on the test stack:
// the fake echo-code renders, the Assistant's model on the fake server writes (scripted with `when`, so no other
// spec's turns are taken). A fresh user's board has a scene with Mara; Add › Video › Code adds a Code shot and opens
// its dialog (style, text, Brief, Stills first); Run writes it to its stills (the block waits, amber), the dialog's
// stills and Render; the take lands (Done); the menus (frame 4); Send to Timeline takes it. Screenshots go to E2E_SHOTS
// (default test-results/magic-code).
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN, newUser, signIn, type Creds } from "./users";
import { fake } from "./fake";

test.describe.configure({ mode: "serial" });

const SHOTS = process.env.E2E_SHOTS ?? "test-results/magic-code";
mkdirSync(SHOTS, { recursive: true });
const hex = randomUUID().slice(0, 8);
const MODEL = `mcode-${hex}`;
const PROV = `srv-${MODEL}`;
const TOKEN = `mshot-${hex}`;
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
let boardId = "";
let snapshot: Record<string, unknown> | null = null;

const put = async (p: Page, path: string, data: unknown) => {
  const r = await p.request.put(`/api${path}`, { data });
  expect(r.ok(), `PUT ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
};
/** The writer's next turns, taken only by this shot (its brief carries TOKEN). */
const turns = (...tools: string[]) =>
  fake("POST", "/__script", {
    [MODEL]: tools.map((tool) => ({ tool_calls: [{ tool, args: {} }], when: TOKEN })),
  });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  user = await newUser(browser, "mcode");
  adminCtx = await browser.newContext();
  admin = await adminCtx.newPage();
  await signIn(admin, ADMIN);
  snapshot = await (await admin.request.get("/api/v1/studio/admin/assistant")).json();
  await put(admin, `/v1/studio/admin/providers/${PROV}`, { ...SERVER, models: [MODEL] });
  await put(admin, "/v1/studio/admin/assistant", { enabled: true, provider: PROV, model: null });
  ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  await signIn(page, user);
  // a board with a scene (its heading, text and Mara) over the Shots lane and a Look: the Code shot's brief
  const r = await page.request.post("/api/v1/studio/magic/boards", {
    data: {
      name: "The Last Tide",
      doc: {
        target: { width: 1280, height: 720, fps: 24, sample_rate: 48000 },
        lanes: [
          { id: "script", name: "Script", role: "script" },
          { id: "shots", name: "Shots", role: "shots" },
        ],
        blocks: [
          {
            id: "sc1",
            lane: "script",
            at: 0,
            length: 240,
            kind: "scene",
            name: "Scene 1",
            request: {
              kind: "scene",
              heading: "EXT. BUS STOP – NIGHT",
              text: "Rain. Mara waits under the shelter.",
              refs: [{ asset: "mara" }],
            },
            takes: [],
            effects: [],
          },
        ],
        links: [],
        transitions: [],
        assets: [
          {
            id: "mara",
            kind: "character",
            handle: "mara",
            name: "Mara",
            sheet: [],
            note: "yellow raincoat",
          },
        ],
        notes: [],
        look_book: {
          words: "rain, sodium light",
          palette: [{ hex: "#1d2a3a", name: "Ink" }],
          pictures: [],
        },
      },
    },
  });
  expect(r.ok(), `POST board: ${r.status()} ${await r.text()}`).toBeTruthy();
  boardId = (await r.json()).id;
});

test.afterAll(async () => {
  try {
    const s = snapshot as { enabled?: boolean; provider?: string | null; model?: string | null };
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

test("Add › Video › Code: the Code shot's dialog (frame 2)", async () => {
  await page.goto(`/magic?b=${boardId}`);
  const lane = page.getByRole("group", { name: "Lane Shots" });
  await lane.getByText("Empty · click to add").click({ position: { x: 7, y: 10 } });
  const add = page.getByRole("dialog", { name: /Add at 0:00 · Shots/ });
  await add.getByRole("button", { name: "Code", exact: true }).click();
  await add.getByRole("button", { name: "Add", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Code · Code 1" });
  await expect(dlg).toBeVisible();
  // the style picker's first style, its text, the prompt, the brief from the board
  await expect(dlg.getByRole("button", { name: /^Style: / })).toBeVisible();
  const title = dlg.getByRole("textbox", { name: "Title" });
  if (await title.count()) await title.fill("The Last Tide");
  await dlg.getByRole("textbox", { name: "Prompt" }).fill(`Slow open on the harbour ${TOKEN}`);
  await expect(dlg.getByRole("button", { name: /Brief/ })).toContainText(
    "EXT. BUS STOP · @mara · Look",
  );
  // the foot: no Upscale, no Sound; Stills first on for this block
  const foot = dlg.locator(".bb");
  await expect(foot.getByRole("button", { name: /^Upscale/ })).toHaveCount(0);
  const stills = foot.getByRole("switch", { name: "Stills first" });
  await expect(stills).toHaveAttribute("aria-checked", "false"); // off by default on a board
  await stills.click();
  await expect(stills).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: `${SHOTS}/2-dialog.png` });
  // 2b: the Size chip, Own: any even size
  await foot.getByRole("button", { name: /^Size/ }).click();
  await page.getByRole("group", { name: "Size" }).getByRole("button", { name: "Own" }).click();
  await expect(page.getByRole("spinbutton", { name: "Width" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/2b-size.png` });
  await page.getByRole("group", { name: "Size" }).getByRole("button", { name: "Board" }).click();
  await page.keyboard.press("Escape");
});

test("Run: Writing, then the stills (frames 1 and 3); Render; Done", async () => {
  test.setTimeout(300_000);
  const dlg = page.getByRole("dialog", { name: "Code · Code 1" });
  turns("finish", "finish");
  await dlg.locator(".bb .key").click();
  // the block waits at its stills: amber, its stills in the strip
  const blk = page.getByRole("group", { name: "Lane Shots" }).getByRole("button", {
    name: /^Code block Code 1/,
  });
  await expect(dlg.getByRole("group", { name: "Stills", exact: true })).toBeVisible({
    timeout: 150_000,
  });
  await expect(dlg.getByRole("group", { name: "Stills first" })).toBeVisible();
  await expect(dlg.locator(".mst.wait")).toHaveText("Stills · waiting");
  await page.screenshot({ path: `${SHOTS}/3-waiting-dialog.png` });
  await dlg.getByRole("button", { name: "Close" }).click();
  await expect(dlg).toBeHidden();
  await expect(blk).toContainText("Stills · waiting");
  await expect(blk).toHaveClass(/\bwt\b/);
  await page.screenshot({ path: `${SHOTS}/1-board-waiting.png` });
  // frame 4: the waiting block's menu: Render, Fix…, Stop; Change… needs a take
  await blk.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Render/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Fix…/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Change…/ })).toContainText("No code take");
  await expect(menu.getByRole("menuitem", { name: /^Upscale…/ })).toContainText("Change size");
  await page.screenshot({ path: `${SHOTS}/4-menu-waiting.png` });
  await menu.getByRole("menuitem", { name: /^Render/ }).click();
  await expect(blk).toContainText("Done", { timeout: 150_000 });
  await page.screenshot({ path: `${SHOTS}/1-board-done.png` });
});

test("Done: its menu and the take's (frame 4); Send to Timeline takes it", async () => {
  const blk = page.getByRole("group", { name: "Lane Shots" }).getByRole("button", {
    name: /^Code block Code 1/,
  });
  await blk.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /^Change…/ })).not.toContainText("No code take");
  await expect(menu.getByRole("menuitem", { name: "Download code" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Fix…/ })).toContainText("Not waiting");
  await page.screenshot({ path: `${SHOTS}/4-menu-done.png` });
  await page.keyboard.press("Escape");
  // its take in the dialog: Edit code shot…, Re-render…, Download code
  await blk.dblclick();
  const dlg = page.getByRole("dialog", { name: "Code · Code 1" });
  await dlg.getByRole("listitem", { name: /^Take 1/ }).click({ button: "right" });
  await expect(
    page.getByRole("menu").getByRole("menuitem", { name: "Edit code shot…" }),
  ).toBeVisible();
  await expect(page.getByRole("menu").getByRole("menuitem", { name: "Re-render…" })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/4-take-menu.png` });
  await page.keyboard.press("Escape");
  await dlg.getByRole("button", { name: "Close" }).click();
  await expect(dlg).toBeHidden();
  // Send to Timeline: a new sequence with the Code shot's take
  await page.getByRole("button", { name: "Send to Timeline" }).click();
  const send = page.getByRole("dialog", { name: /Send to Timeline/ });
  await expect(send).toContainText("1 shot on V1");
  await page.screenshot({ path: `${SHOTS}/5-send.png` });
  await send.getByRole("button", { name: "Send", exact: true }).click();
  await expect(send).toBeHidden({ timeout: 60_000 });
  const r = await page.request.get(`/api/v1/studio/magic/boards/${boardId}/sends`);
  expect(r.ok()).toBeTruthy();
  expect((await r.json()).sends.length).toBe(1);
});
