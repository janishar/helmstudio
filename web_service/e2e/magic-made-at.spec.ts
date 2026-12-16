// alpha.18 row 2: a Magic shot whose shown take is already the board's size shows no "Made at" badge, even when it
// was run under another canvas; one made at another size still does. The echo video floors its size to the 64 px
// grid, so a run under 320 × 144 makes a 320 × 128 take: Shot 1 runs there, Shot 2 under 512 × 256, then the board
// moves to 320 × 128 (API setup); the board in the browser shows the badge on Shot 2 only.
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

const BOARDS = "/api/v1/studio/magic/boards";

const shot = (id: string, at: number, prompt: string) => ({
  id,
  lane: "shots",
  at,
  length: 24,
  kind: "video",
  name: `Shot ${id.slice(1)}`,
  request: { kind: "video", model: "echo-video", prompt, advanced: { "video.delay_ms": 0 } },
  takes: [],
  effects: [],
});

async function call(page: Page, method: "GET" | "POST", path: string, data?: unknown) {
  const r = await page.request.fetch(path, { method, data });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
}

test("a shot already at the board's size has no Made at; one made at another size does", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const user = await newUser(browser, "made-at");
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  await signIn(page, user);

  const doc = {
    target: { width: 512, height: 256, fps: 24, sample_rate: 48000 },
    lanes: [{ id: "shots", name: "Shots", role: "shots" }],
    blocks: [shot("s1", 0, "a pier at dusk"), shot("s2", 24, "rain on the water")],
    links: [],
    transitions: [],
    assets: [],
    notes: [],
  };
  const b = await call(page, "POST", BOARDS, { name: "Made at", doc });
  const base = `${BOARDS}/${b.id}`;
  const run = async (block: string) => {
    const now = await call(page, "GET", base);
    await call(page, "POST", `${base}/run`, { revision: now.revision, blocks: [block] });
    await expect
      .poll(async () => (await call(page, "GET", base)).status[block].status, { timeout: 60_000 })
      .toBe("done");
  };
  const canvas = async (width: number, height: number) => {
    const now = await call(page, "GET", base);
    await call(page, "POST", `${base}/edits`, {
      base_revision: now.revision,
      ops: [{ op: "canvas", width, height }],
    });
  };
  await run("s2"); // made at 512 × 256
  await canvas(320, 144);
  await run("s1"); // run under 320 × 144, its take 320 × 128
  await canvas(320, 128);

  const board = await call(page, "GET", base);
  const take = board.takes[board.doc.blocks[0].takes.at(-1)];
  expect([take.width, take.height]).toEqual([320, 128]);
  expect(board.status.s1.made_at).toBeUndefined();
  expect(board.status.s2.made_at).toEqual({ width: 512, height: 256, fps: 24 });

  await page.goto(`/magic?b=${b.id}`);
  const s1 = page.getByRole("button", { name: /^Video block Shot 1, / });
  const s2 = page.getByRole("button", { name: /^Video block Shot 2, / });
  await expect(s1).toContainText("Done");
  await expect(s2).toContainText("Done");
  await expect(s2.getByTitle(/^Made at 512 × 256 · 24 fps/)).toHaveText("512 × 256");
  await expect(s1.getByTitle(/^Made at /)).toHaveCount(0);
  await page.close();
});
