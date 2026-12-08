// Mixer Regenerate (plan 66) as the user test of 2026-12-09 found it: ⌥ drag on a lower lane's clip draws a range
// there (the clip stays put), the range's Regenerate bar sits on that lane, and the popover's footer keeps Cancel and
// the key on one line at 40 px. Two uploaded sounds make the mix (API setup); the rest is done in the browser.
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

/** A silent 16-bit mono 8 kHz WAV of `s` seconds. */
function wav(s: number): Buffer {
  const n = 8000 * s * 2;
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
  return b;
}

async function upload(page: Page, s: number): Promise<string> {
  const data = wav(s);
  const r = await page.request.post("/api/v1/studio/uploads", {
    data: {
      filename: "part.wav",
      content_type: "audio/wav",
      bytes: data.length,
      duration_s: s,
      sound: "music",
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const up = await r.json();
  const put = await page.request.put(up.upload_url, {
    data,
    headers: { "Content-Type": "audio/wav" },
  });
  expect(put.status()).toBe(204);
  expect(
    (await page.request.post(`/api/v1/studio/uploads/${up.take_id}/complete`)).ok(),
  ).toBeTruthy();
  return up.take_id;
}

test("⌥ drag draws a range on its own lane; the popover footer stays on one line", async ({
  browser,
}) => {
  const user = await newUser(browser, "mixer-regen");
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  await signIn(page, user);
  const takes = [await upload(page, 40), await upload(page, 40)];
  const made = await page.request.post("/api/v1/studio/mixer/mixes", { data: { takes } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const mix = await made.json();
  await page.goto(`/mixer?m=${mix.id}`);

  const lanes = page.locator(".mx-lt");
  const clip = lanes.nth(1).locator(".mx-cl");
  await expect(clip).toBeVisible();
  const box = (await clip.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");

  await expect(lanes.nth(1).locator(".rg-rng")).toBeVisible();
  await expect(lanes.nth(0).locator(".rg-rng")).toHaveCount(0);
  const bar = lanes.nth(1).locator(".rg-bar");
  const lane = (await lanes.nth(1).boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(lane.y);
  expect(b.y + b.height).toBeLessThanOrEqual(lane.y + lane.height + 1);
  const after = await (await page.request.get(`/api/v1/studio/mixer/mixes/${mix.id}`)).json();
  expect(after.doc.tracks[1].clips[0].at).toBe(0); // not moved

  await bar.getByRole("button", { name: "Regenerate" }).click();
  const foot = page.locator(".rg-ft");
  const cancel = (await foot.getByRole("button", { name: "Cancel" }).boundingBox())!;
  const key = (await foot.locator(".key").boundingBox())!;
  expect(Math.round(key.height)).toBe(40);
  expect(Math.round(cancel.height)).toBe(40);
  expect(Math.abs(key.y - cancel.y)).toBeLessThan(2);
});
