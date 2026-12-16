// Gallery group by session (alpha.18 row 1, API 1.172; docs/mock/GallerySessions.dc.html frames 1-3): View ▾ › Group:
// Session draws a heading per session (name, place, count), newest first, No session last; a click collapses one (kept
// on reload); the heading menu renames and deletes a session (its takes move under No session). Three sessions of echo
// takes and an upload are made through the API (setup); the rest is done in the browser.
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

async function post(page: Page, path: string, data: unknown) {
  const r = await page.request.post(`/api${path}`, { data });
  expect(r.ok(), `POST ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
}

/** A session with `n` echo takes, made one after the other. */
async function session(page: Page, title: string, n: number) {
  const s = await post(page, "/v1/studio/sessions", { title });
  for (let i = 0; i < n; i++) {
    const run = await post(page, `/v1/studio/sessions/${s.id}/runs`, {
      workflow_id: "echo",
      inputs: { "prompt.text": `${title} ${i + 1}`, "echo.steps": 2, "echo.delay_ms": 50 },
    });
    await expect
      .poll(
        async () => (await (await page.request.get(`/api/v1/studio/runs/${run.id}`)).json()).status,
        {
          timeout: 60_000,
        },
      )
      .toBe("succeeded");
  }
  return s.id as string;
}

/** A silent 1 s 8 kHz WAV, uploaded: a take with no session. */
async function upload(page: Page) {
  const n = 16000;
  const b = Buffer.alloc(44 + n);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + n, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n, 40);
  const up = await post(page, "/v1/studio/uploads", {
    filename: "loose.wav",
    content_type: "audio/wav",
    bytes: b.length,
    duration_s: 1,
    sound: "music",
  });
  expect(
    (
      await page.request.put(up.upload_url, { data: b, headers: { "Content-Type": "audio/wav" } })
    ).status(),
  ).toBe(204);
  expect(
    (await page.request.post(`/api/v1/studio/uploads/${up.take_id}/complete`)).ok(),
  ).toBeTruthy();
}

test("group by session: headings newest first, collapse kept, rename and delete from the heading menu", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const user = await newUser(browser, "gallery-sessions");
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  await signIn(page, user);
  await upload(page);
  await session(page, "Harbour", 2);
  await session(page, "Lighthouse", 1);
  await session(page, "Gulls", 3);

  await page.goto("/gallery");
  await expect(page.getByRole("heading", { name: "Gallery", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: /^View/ }).click();
  await page.getByRole("menuitemcheckbox", { name: "Session", exact: true }).click();

  // a heading per session: newest first, No session last; name, place pill, count
  const sections = page.locator("section[aria-label]");
  await expect(sections).toHaveCount(4);
  // the list read before stays until the grouped page comes: wait for the sessions' names
  await expect
    .poll(() => sections.evaluateAll((s) => s.map((x) => x.getAttribute("aria-label"))))
    .toEqual(["Gulls", "Lighthouse", "Harbour", "No session"]);
  const head = (name: string) =>
    page.getByRole("region", { name, exact: true }).locator(":scope > button");
  await expect(head("Gulls")).toHaveText("GullsCreate3");
  await expect(head("Harbour")).toHaveText("HarbourCreate2");
  await expect(head("No session")).toHaveText("No session1");
  await expect(page.getByRole("list", { name: "Gulls" }).getByRole("listitem")).toHaveCount(3);

  // a click collapses a session; kept on this device (reload keeps Session and the collapse)
  await head("Harbour").click();
  await expect(head("Harbour")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("list", { name: "Harbour" })).toHaveCount(0);
  await page.reload();
  await expect(head("Harbour")).toHaveAttribute("aria-expanded", "false");
  await expect(head("Gulls")).toHaveAttribute("aria-expanded", "true");
  await head("Harbour").click();
  await expect(page.getByRole("list", { name: "Harbour" }).getByRole("listitem")).toHaveCount(2);

  // the heading menu (ContextMenus frame 37)
  await head("Lighthouse").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Lighthouse" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Open project",
    "Rename…",
    "Collapse",
    "Collapse all",
    "Select all 1",
    "Delete session…",
  ]);
  await menu.getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("dialog", { name: "Rename session" });
  await rename.getByLabel("Title").fill("Beacon");
  await rename.getByLabel("Title").press("Enter");
  await expect(head("Beacon")).toHaveText("BeaconCreate1");
  await expect(page.getByRole("region", { name: "Lighthouse", exact: true })).toHaveCount(0);

  await head("Beacon").click({ button: "right" });
  await page
    .getByRole("menu", { name: "Beacon" })
    .getByRole("menuitem", { name: "Delete session…" })
    .click();
  const ask = page.getByRole("dialog", { name: "Delete Beacon?" });
  await ask.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("region", { name: "Beacon", exact: true })).toHaveCount(0);
  // its take stays, under No session
  await expect(head("No session")).toHaveText("No session2");
  await expect(sections).toHaveCount(3);
});
