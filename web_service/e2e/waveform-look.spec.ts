// Waveform look (alpha.18 row 10, plan 76; docs/mock/WaveformLook.dc.html W1, W2, W6, W7): Wave is the default in
// Create's player; − / + zoom it (Fit back); Settings › Appearance › Bars switches every waveform at once and is kept on
// this device (reload); the full-screen viewer has the same zoom. Create's stage plays a 30 s echo song in a session
// (API setup): an upload has no session, so Create can't show one, and 4 s is too short to zoom (8 ms a column at most).
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

async function post(page: Page, path: string, data: unknown) {
  const r = await page.request.post(`/api${path}`, { data });
  expect(r.ok(), `POST ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
}

test("Wave by default, Bars kept per device, zoom in Create and full screen", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const user = await newUser(browser, "waveform");
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  await signIn(page, user);
  const s = await post(page, "/v1/studio/sessions", { title: "Rain song" });
  const run = await post(page, `/v1/studio/sessions/${s.id}/runs`, {
    workflow_id: "echo-music",
    inputs: { "prompt.text": "soft rain", "music.seconds": 30, "music.delay_ms": 0 },
  });
  await expect
    .poll(
      async () => (await (await page.request.get(`/api/v1/studio/runs/${run.id}`)).json()).status,
      {
        timeout: 60_000,
      },
    )
    .toBe("succeeded");

  const wave = () => page.getByRole("group", { name: "Waveform of the take" });
  const zoom = () => page.getByRole("group", { name: "Zoom" });
  const level = () => zoom().locator(".tl-zv");

  // Create's player: Wave (a canvas) by default; − never under fit; + zooms, Fit goes back
  await page.goto(`/?s=${s.id}`);
  await expect(wave().locator("canvas")).toBeVisible();
  await expect(level()).toHaveText("×1");
  await zoom().getByRole("button", { name: "Zoom out" }).click();
  await expect(level()).toHaveText("×1");
  await expect(zoom().getByRole("button", { name: "Zoom to fit" })).toHaveCount(0);
  for (let i = 0; i < 4; i++) await zoom().getByRole("button", { name: "Zoom in" }).click();
  await expect(level()).toHaveText("×2");
  // 1.25⁴ shows ×2; two steps out, 1.25²: ×1.6
  for (let i = 0; i < 2; i++) await zoom().getByRole("button", { name: "Zoom out" }).click();
  await expect(level()).toHaveText("×1.6");
  await zoom().getByRole("button", { name: "Zoom to fit" }).click();
  await expect(level()).toHaveText("×1");

  // Settings › Appearance: Wave is picked; Bars applies at once and is kept on reload
  await page.goto("/settings?tab=appearance");
  await expect(page.getByRole("radio", { name: "Wave" })).toBeChecked();
  await page.getByText("Bars", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Bars" })).toBeChecked();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Bars" })).toBeChecked();

  await page.goto(`/?s=${s.id}`);
  await expect(wave()).toBeVisible();
  await expect(wave().locator("canvas")).toHaveCount(0);
  await expect(wave().locator("span.flex-1")).toHaveCount(100);

  // the full-screen viewer (F on Create; a sound's menus have no Full screen): Bars too, its own zoom
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("f");
  const full = page.locator("dialog[open]"); // named by the take's title
  const fw = full.getByRole("group", { name: "Waveform of the take" });
  await expect(fw).toBeVisible();
  await expect(fw.locator("canvas")).toHaveCount(0);
  const fz = full.getByRole("group", { name: "Zoom" });
  await expect(fz.locator(".tl-zv")).toHaveText("×1");
  await fz.getByRole("button", { name: "Zoom in" }).click();
  await expect(fz.locator(".tl-zv")).toHaveText("×1.3");
  await fz.getByRole("button", { name: "Zoom to fit" }).click();
  await expect(fz.locator(".tl-zv")).toHaveText("×1");
});
