// alpha.18 rows 8 and 7 (Slow-mo, plan 79), on the fake stack's echo-fill. Setup through the API: a Magic shot made
// on Echo video and slowed to 0.5× with RIFE (its fill version ready), and a sequence of the same take slowed the
// same way. Row 8: a new version forced through the fill route (not the board's or the sequence's own edit) shows
// Waiting on the board's shot and on the Timeline clip, each open in its own tab, then the new version on both. The
// fake runner takes one run at a time, so a long Echo video run queued first holds the fill at Waiting until it is
// stopped. Row 7: the version the new one replaced is no longer used: the clip's Slow-mo › Delete unused… deletes it.
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

test.describe.configure({ mode: "serial" });

const S = "/api/v1/studio";
const BOARDS = `${S}/magic/boards`;

let board: Page;
let timeline: Page;
let take = "";
let tlId = "";
let boardId = "";
let d = 0;

async function call(page: Page, method: "GET" | "POST" | "DELETE", path: string, data?: unknown) {
  const r = await page.request.fetch(path, { method, data });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.status() === 204 ? null : r.json();
}

type Fill = { state: string; current: boolean; take_id: string | null; used: boolean };
const fills = async (path: string, id: string): Promise<Fill[]> =>
  (await call(board, "GET", path)).fills?.[id] ?? [];
const readyNow = (l: Fill[]) => l.some((f) => f.current && f.state === "ready");

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const user = await newUser(browser, "slowmo18");
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  board = await ctx.newPage();
  await signIn(board, user);
  timeline = await ctx.newPage();

  // a shot made on Echo video (24 frames at 24 fps), then trimmed to twice that and slowed with RIFE
  const doc = {
    target: { width: 512, height: 256, fps: 24, sample_rate: 48000 },
    lanes: [{ id: "shots", name: "Shots", role: "shots" }],
    blocks: [
      {
        id: "s1",
        lane: "shots",
        at: 0,
        length: 24,
        kind: "video",
        name: "Shot 1",
        request: {
          kind: "video",
          model: "echo-video",
          prompt: "a fox in the snow",
          advanced: { "video.delay_ms": 0 },
        },
        takes: [],
        effects: [],
      },
    ],
    links: [],
    transitions: [],
    assets: [],
    notes: [],
  };
  const b = await call(board, "POST", BOARDS, { name: "Slow fox", doc });
  boardId = b.id;
  const base = `${BOARDS}/${b.id}`;
  await call(board, "POST", `${base}/run`, { revision: 1, blocks: ["s1"] });
  await expect
    .poll(async () => (await call(board, "GET", base)).status.s1.status, { timeout: 60_000 })
    .toBe("done");
  let now = await call(board, "GET", base);
  take = now.doc.blocks[0].takes[0];
  d = now.takes[take].duration_s;
  await call(board, "POST", `${base}/edits`, {
    base_revision: now.revision,
    ops: [
      { op: "trim", id: "s1", length: Math.round(d * 24 * 2) },
      { op: "block", id: "s1", set: { speed: "fill", frames: "rife" } },
    ],
  });
  await expect.poll(async () => readyNow(await fills(base, "s1")), { timeout: 60_000 }).toBe(true);

  // the same take on a sequence, slowed the same way (the same version plays)
  const tl = await call(board, "POST", `${S}/timelines`, { take_ids: [take] });
  tlId = tl.id;
  const clip = tl.tracks[0].clips[0].id;
  await call(board, "POST", `${S}/timelines/${tl.id}/edits`, {
    base_revision: tl.revision,
    ops: [{ op: "set", clip, speed: "fill", hold: 2 * d, frames: "rife" }],
  });
  now = `${S}/timelines/${tl.id}`;
  await expect.poll(async () => readyNow(await fills(now, clip)), { timeout: 60_000 }).toBe(true);
});
test.afterAll(async () => {
  await board?.context().close();
});

const shot = () => board.getByRole("button", { name: /^Video block Shot 1, / });
const clip = () =>
  timeline.getByRole("group", { name: "V1: the picture" }).getByRole("button").first();

test("row 8: a fill started through the fill route shows Waiting on the shot and the clip", async () => {
  test.setTimeout(150_000);
  await board.goto(`/magic?b=${boardId}`);
  await timeline.goto(`/timeline?t=${tlId}`);
  await expect(shot()).toContainText("RIFE");
  await expect(clip()).toContainText("RIFE");

  // hold the one fake runner with a long run, then force a new version of the same span
  const s = await call(board, "POST", `${S}/sessions`, { title: "Blocker" });
  const blocker = await call(board, "POST", `${S}/sessions/${s.id}/runs`, {
    workflow_id: "echo-video",
    inputs: {
      "prompt.text": "hold the runner",
      "canvas.width": 256,
      "canvas.height": 128,
      "duration.frames": 25,
      "duration.fps": 24,
      "video.steps": 200,
      "video.delay_ms": 300,
    },
  });
  try {
    await call(board, "POST", `${S}/takes/${take}/fill`, {
      in: 0,
      out: d,
      frames: Math.round(2 * d * 24),
      fps: 24,
      model: "rife",
    });
    await expect(shot()).toContainText("Waiting");
    await expect(clip()).toContainText("Waiting");
  } finally {
    await call(board, "POST", `${S}/runs/${blocker.id}/cancel`);
  }
  // once it lands, both play the new version
  await expect(shot()).toContainText("RIFE", { timeout: 60_000 });
  await expect(shot()).not.toContainText("Waiting");
  await expect(clip()).toContainText("RIFE", { timeout: 60_000 });
  await expect(clip()).not.toContainText("Waiting");
});

test("row 7: Delete unused deletes the version the new one replaced", async () => {
  const path = `${S}/timelines/${tlId}`;
  const id = (await call(board, "GET", path)).tracks[0].clips[0].id;
  await expect.poll(async () => (await fills(path, id)).length, { timeout: 30_000 }).toBe(2);
  const [plays, old] = await fills(path, id);
  expect([plays.used, old.used]).toEqual([true, false]);

  await timeline.reload();
  // the clip's Slow-mo state loads after the clip: its menu has no Slow-mo › until then (flaked in the full run)
  await expect(clip()).toContainText("RIFE");
  await clip().click({ button: "right" });
  await timeline.getByRole("menuitem", { name: /^Slow-mo/ }).click();
  await timeline.getByRole("menuitem", { name: "Delete unused…" }).click();
  const ask = timeline.getByRole("dialog", { name: /^Delete 1 unused\? · / });
  await expect(ask).toContainText("Keeps RIFE");
  await ask.getByRole("button", { name: "Delete" }).click();
  await expect(timeline.getByText(/^Deleted 1 · /)).toBeVisible();

  const left = await fills(path, id);
  expect(left.map((f) => f.take_id)).toEqual([plays.take_id]);
  expect((await board.request.get(`${S}/takes/${old.take_id}`)).status()).toBe(404);
  expect((await board.request.get(`${S}/takes/${plays.take_id}`)).ok()).toBeTruthy();
});
