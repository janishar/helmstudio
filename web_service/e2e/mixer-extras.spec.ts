// Mixer extras (alpha.18 row 9, plan 85, board docs/mock/MixerExtrasBoard.dc.html XR1-XR12): record a take from the
// mic (Chromium's fake device), stretch and pitch one clip, key a compressor from another track. The mixes are made
// through the API from uploaded sounds (as mixer-regen.spec.ts); the features are driven in the browser.
import { expect, test, type Browser, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

// the fake mic for this file only: a beep, the permission prompt answered yes
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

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

type Doc = {
  tracks: {
    id: string;
    name: string;
    clips: { id: string; take_id: string; stretch?: { ratio: number; semitones: number } }[];
    compressor?: { on?: boolean; key?: string };
  }[];
};

/** A new user signed in, with a mix of `n` uploaded 10 s sounds, the tracks named `names` (API setup). */
async function mixOf(browser: Browser, name: string, names: string[]) {
  const user = await newUser(browser, name);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.grantPermissions(["microphone"]);
  const page = await ctx.newPage();
  await signIn(page, user);
  const takes: string[] = [];
  while (takes.length < names.length) takes.push(await upload(page, 10));
  const made = await page.request.post("/api/v1/studio/mixer/mixes", { data: { takes } });
  expect(made.ok(), await made.text()).toBeTruthy();
  const mix = await made.json();
  const ops = (mix.doc as Doc).tracks.map((t, i) => ({
    op: "track",
    id: t.id,
    set: { name: names[i] },
  }));
  const named = await page.request.post(`/api/v1/studio/mixer/mixes/${mix.id}/edits`, {
    data: { base_revision: mix.revision, ops },
  });
  expect(named.ok(), await named.text()).toBeTruthy();
  const doc = async (): Promise<Doc> =>
    (await (await page.request.get(`/api/v1/studio/mixer/mixes/${mix.id}`)).json()).doc;
  await page.goto(`/mixer?m=${mix.id}`);
  return { page, mix, doc };
}

test("Record from the mic: the take lands as a clip on a new Mic track", async ({ browser }) => {
  const { page, doc } = await mixOf(browser, "mixer-rec", ["Bass"]);
  const lanes = page.locator(".mx-lt");
  await expect(lanes).toHaveCount(1);

  // nothing armed: Record arms a new track "Mic", counts in a bar, then records
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await expect(page.locator(".rec-cl")).toContainText("● 0:02");
  await stop.click();

  await expect(page.getByRole("button", { name: "Record", exact: true })).toBeVisible();
  await expect(lanes).toHaveCount(2);
  await expect(lanes.nth(1).locator(".mx-cl")).toBeVisible();
  const mic = (await doc()).tracks.find((t) => t.name === "Mic");
  expect(mic?.clips).toHaveLength(1);

  await page.reload();
  await expect(lanes.nth(1).locator(".mx-cl")).toBeVisible();
});

test("Stretch and pitch one clip: 150% · +2 st shows and stays", async ({ browser }) => {
  const { page, doc } = await mixOf(browser, "mixer-stretch", ["Bass", "Drums"]);
  const clip = page.locator(".mx-lt").nth(0).locator(".mx-cl");
  await expect(clip).toBeVisible();
  const other = page.locator(".mx-lt").nth(1).locator(".mx-cl"); // the same 10 s, not stretched

  await clip.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Stretch and pitch…" }).click();
  const len = page.getByRole("slider", { name: "Length" });
  await len.focus();
  for (let i = 0; i < 5; i++) await len.press("Shift+ArrowUp"); // +10% each
  const pitch = page.getByRole("slider", { name: "Pitch" });
  await pitch.focus();
  for (let i = 0; i < 2; i++) await pitch.press("Shift+ArrowUp"); // +1 st each
  await page.getByRole("button", { name: "Apply" }).click();

  const shows = async () => {
    // the clip is half as long again; running, its band; done, its badge; failed, "Stretch failed"
    await expect
      .poll(async () => (await clip.boundingBox())!.width / (await other.boundingBox())!.width)
      .toBeCloseTo(1.5, 1);
    await expect(
      page
        .locator(".mx-lt")
        .nth(0)
        .getByText(/150% · \+2 st|Stretch \d+%|Stretch failed/),
    ).toBeVisible();
  };
  await shows();
  const c = (await doc()).tracks[0].clips[0];
  expect(c.stretch).toMatchObject({ ratio: 1.5, semitones: 2 });
  await page.reload();
  await shows();
  expect((await doc()).tracks[1].clips[0].stretch).toBeUndefined(); // the other clip as it was
});

test("Sidechain: Kick keys Bass's compressor, shown and kept", async ({ browser }) => {
  const { page, doc } = await mixOf(browser, "mixer-sc", ["Bass", "Kick"]);
  const comp = page.getByRole("button", { name: /^Comp/ }).first();
  await expect(comp).toBeVisible();
  await comp.click();
  const pop = page.getByRole("dialog");
  await pop.getByRole("switch", { name: "Comp on" }).click();
  await pop.getByRole("button", { name: "Key: Itself" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Kick" }).click();
  await expect(pop.getByRole("button", { name: "Key: Kick" })).toBeVisible();

  // the strip's Comp chip reads the key (XR10)
  const chip = page.getByRole("button", { name: "Comp", exact: true });
  const shows = async () => {
    await expect(chip).toHaveAttribute("title", "Comp ← Kick");
    await expect(chip).toContainText("Kick");
  };
  await shows();
  const bass = (await doc()).tracks.find((t) => t.name === "Bass")!;
  const kick = (await doc()).tracks.find((t) => t.name === "Kick")!;
  expect(bass.compressor).toMatchObject({ on: true, key: kick.id });
  await page.reload();
  await shows();
});
