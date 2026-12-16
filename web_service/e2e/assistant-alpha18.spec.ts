// The Assistant's alpha.18 row 5 fixes, with the test stack's fake model (e2e/fake.ts): a tool call whose input the
// model wrapped in {"arguments": {...}} is unwrapped and runs (no "Broken answer"), and navigate /mixer with m opens
// that mix. The mix is two uploaded sounds (API setup); the admin's assistant settings are put back after.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, newUser, signIn } from "./users";
import { script } from "./fake";

const MODEL = `asst18-${randomUUID().slice(0, 8)}`;
const PROV = `srv-${MODEL}`;

/** A silent 16-bit mono 8 kHz WAV of `s` seconds, uploaded: its take id. */
async function upload(page: Page, s: number): Promise<string> {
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
  const r = await page.request.post("/api/v1/studio/uploads", {
    data: {
      filename: "part.wav",
      content_type: "audio/wav",
      bytes: b.length,
      duration_s: s,
      sound: "music",
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const up = await r.json();
  const put = await page.request.put(up.upload_url, {
    data: b,
    headers: { "Content-Type": "audio/wav" },
  });
  expect(put.status()).toBe(204);
  expect(
    (await page.request.post(`/api/v1/studio/uploads/${up.take_id}/complete`)).ok(),
  ).toBeTruthy();
  return up.take_id;
}

test("a wrapped tool call runs; navigate opens a mix by its id", async ({ browser }) => {
  test.setTimeout(150_000);
  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, ADMIN);
  const before = await (await admin.request.get("/api/v1/studio/admin/assistant")).json();
  const put = async (path: string, data: unknown) => {
    const r = await admin.request.put(`/api${path}`, { data });
    expect(r.ok(), `PUT ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  };
  try {
    await put(`/v1/studio/admin/providers/${PROV}`, {
      kind: "server",
      title: "Fake server",
      base_url: "http://fake-openai:8000/v1",
      host: "fake",
      memory_gb: 0.5,
      timeout_s: 30,
      models: [MODEL],
    });
    await put("/v1/studio/admin/assistant", {
      enabled: true,
      provider: PROV,
      model: null,
      limits: before.limits,
    });

    const user = await newUser(browser, "assistant18");
    const page = await (
      await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ).newPage();
    await signIn(page, user);
    const made = await page.request.post("/api/v1/studio/mixer/mixes", {
      data: { takes: [await upload(page, 4), await upload(page, 4)] },
    });
    expect(made.ok(), await made.text()).toBeTruthy();
    const mix = await made.json();

    const drawer = page.getByRole("complementary", { name: "Assistant" });
    const box = drawer.getByLabel("Message the assistant");
    const line = (t: RegExp) =>
      drawer
        .getByRole("list", { name: "What it did" })
        .getByRole("listitem")
        .filter({ hasText: t })
        .last();
    await page.goto("/gallery");
    const dock = page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("button", { name: /^Assistant/ });
    if ((await dock.getAttribute("aria-expanded")) !== "true") await dock.click();
    await expect(drawer).toBeVisible();

    // the model wraps navigate's input once in {"arguments": {...}}: unwrapped, it runs and opens the mix
    script(
      MODEL,
      {
        content: "Opening your mix.",
        tool_calls: [
          { tool: "navigate", args: { arguments: { to: "/mixer", query: { m: mix.id } } } },
        ],
      },
      { content: "Here is the mix." },
    );
    await box.fill("open my mix");
    await box.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/mixer\\?m=${mix.id}`));
    await expect(drawer.getByText("Here is the mix.").last()).toBeVisible({ timeout: 40_000 });
    await expect(line(/^Opened/)).toBeVisible();
    await expect(drawer.getByText("Broken answer")).toHaveCount(0);
    await expect(page.locator(".mx-lt")).toHaveCount(2); // the mix's two lanes
  } finally {
    await admin.request.put("/api/v1/studio/admin/assistant", {
      data: {
        enabled: before.enabled,
        provider: before.provider,
        model: before.model,
        web_search: before.web_search,
        search_provider: before.search_provider,
        limits: before.limits,
      },
    });
    await admin.request.delete(`/api/v1/studio/admin/providers/${PROV}`);
    await admin.context().close();
  }
});
