// alpha.18 rows 3 and 4: the Timeline's Export on the fake stack (echo-upscale, the fake runner's media worker).
// Setup through the API: a 512 × 256 Echo video shot on a sequence whose canvas is 1024 × 512, so the shot is below
// the output size and the Upscale card offers Auto.
// Row 3: Save to: Download with an Upscale says "Upscales cleared after download"; once the file is saved the clip is
// back on its original take and the upscale take is gone. A cancelled Download export keeps them: the media worker
// (one job at a time) is held by a long 4K export, so the job, its clip already on the upscale, waits; it is stopped
// through the API and the clip stays on the upscale.
// Row 4: the storage restart itself can't be made in a browser test (stopping the shared test stack's storage would
// break the other specs); the web's part is the dialog's Saving line once every frame is written while the file is
// stored (the runner's upload retry): the job's poll is held at that state with page.route, then let through.
import { expect, test, type Page } from "@playwright/test";
import { newUser, signIn } from "./users";

test.describe.configure({ mode: "serial" });

const S = "/api/v1/studio";
let page: Page;

async function call(method: "GET" | "POST", path: string, data?: unknown) {
  const r = await page.request.fetch(path, { method, data });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
  return r.json();
}

/** A 512 × 256 Echo video take, made by a board shot at that canvas. */
async function smallTake(): Promise<string> {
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
  const b = await call("POST", `${S}/magic/boards`, { name: "Small", doc });
  const base = `${S}/magic/boards/${b.id}`;
  await call("POST", `${base}/run`, { revision: 1, blocks: ["s1"] });
  await expect
    .poll(async () => (await call("GET", base)).status.s1.status, { timeout: 60_000 })
    .toBe("done");
  return (await call("GET", base)).doc.blocks[0].takes[0];
}

/** A sequence of `takes` at `w` × `h`. */
async function sequence(takes: string[], w: number, h: number) {
  const tl = await call("POST", `${S}/timelines`, { take_ids: takes });
  return (
    await call("POST", `${S}/timelines/${tl.id}/edits`, {
      base_revision: tl.revision,
      ops: [{ op: "canvas", width: w, height: h }],
    })
  ).timeline;
}

/** The take each export upscale run made. */
async function upscaled(job: { upscale: { runs: { run_id: string }[] } }): Promise<string[]> {
  const out: string[] = [];
  for (const r of job.upscale.runs) {
    await expect
      .poll(async () => (await call("GET", `${S}/runs/${r.run_id}`)).status, { timeout: 60_000 })
      .toBe("succeeded");
    out.push((await call("GET", `${S}/runs/${r.run_id}`)).outputs[0].take_id);
  }
  return out;
}

const onClip = async (tl: string) =>
  (await call("GET", `${S}/timelines/${tl}`)).tracks[0].clips[0].take_id;

let take = "";
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const user = await newUser(browser, "export18");
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await signIn(page, user);
  take = await smallTake();
});
test.afterAll(() => page?.close());

const exportDialog = () => page.getByRole("dialog", { name: /^Export/ });
async function openExport(tl: string) {
  await page.goto(`/timeline?t=${tl}`);
  await page
    .getByRole("main")
    .getByRole("button", { name: /^Export/ })
    .click();
  await expect(exportDialog()).toBeVisible();
}

test("row 3: a Download export with an Upscale clears its upscales once the file is saved", async () => {
  test.setTimeout(150_000);
  const tl = await sequence([take], 1024, 512);
  await openExport(tl.id);
  const dlg = exportDialog();
  await expect(dlg.getByRole("button", { name: /^Upscale/ })).toContainText("1 shot");
  await dlg
    .getByRole("group", { name: "Save to" })
    .getByRole("button", { name: "Download" })
    .click();
  await expect(dlg.getByText("Upscales cleared after download")).toBeVisible();
  // Gallery keeps them: the line goes
  await dlg
    .getByRole("group", { name: "Save to" })
    .getByRole("button", { name: "Gallery" })
    .click();
  await expect(dlg.getByText("Upscales cleared after download")).toBeHidden();
  await dlg
    .getByRole("group", { name: "Save to" })
    .getByRole("button", { name: "Download" })
    .click();

  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && /\/timelines\/[^/]+\/export$/.test(r.url()),
  );
  await dlg.getByRole("button", { name: "Export", exact: true }).click();
  const job = await (await sent).json();
  expect(job.save).toBe("download");
  await expect(dlg.getByText("Downloaded")).toBeVisible({ timeout: 90_000 });

  expect(await onClip(tl.id)).toBe(take);
  const now = await call("GET", `${S}/timelines/${tl.id}`);
  expect(Object.values(now.takes).filter((t) => (t as { upscale_of?: string }).upscale_of)).toEqual(
    [],
  );
  // the upscale run's take is gone: a run lists only live takes, and a deleted one is 404
  const [r] = job.upscale.runs;
  const run = await call("GET", `${S}/runs/${r.run_id}`);
  expect(run.status).toBe("succeeded");
  for (const o of run.outputs ?? [])
    expect((await page.request.get(`${S}/takes/${o.take_id}`)).status()).toBe(404);
  expect((await page.request.get(`${S}/takes/${take}`)).ok()).toBeTruthy();
});

test("row 3: a cancelled Download export keeps its upscale on the clip", async () => {
  test.setTimeout(180_000);
  const tl = await sequence([take], 1024, 512);
  // the blocker: a long 4K re-encode the media worker takes first
  const long = await sequence(Array(40).fill(take), 3840, 2160);
  const block = await call("POST", `${S}/timelines/${long.id}/export`, {
    revision: long.revision,
    settings: { quality: "max" },
  });
  try {
    await expect
      .poll(async () => (await call("GET", `${S}/media-jobs/${block.id}`)).status, {
        timeout: 30_000,
      })
      .toBe("running");
    const job = await call("POST", `${S}/timelines/${tl.id}/export`, {
      revision: tl.revision,
      upscale: { model: "auto" },
      save: "download",
    });
    const [up] = await upscaled(job);
    // its upscale replaced the clip; the export waits behind the blocker
    await expect
      .poll(async () => (await call("GET", `${S}/media-jobs/${job.id}`)).upscale.waiting, {
        timeout: 30_000,
      })
      .toBe(false);
    expect(await onClip(tl.id)).toBe(up);
    expect((await call("GET", `${S}/media-jobs/${job.id}`)).status).not.toBe("succeeded");
    await call("POST", `${S}/media-jobs/${job.id}/cancel`);
    await expect
      .poll(async () => (await call("GET", `${S}/media-jobs/${job.id}`)).status, {
        timeout: 120_000,
      })
      .toBe("cancelled");
    expect(await onClip(tl.id)).toBe(up);
    expect((await page.request.get(`${S}/takes/${up}`)).ok()).toBeTruthy();
  } finally {
    await page.request.post(`${S}/media-jobs/${block.id}/cancel`);
  }
});

test("row 4: the export dialog reads Saving while the written file is stored", async () => {
  test.setTimeout(120_000);
  const tl = await sequence([take], 512, 256); // at size: no upscale
  await openExport(tl.id);
  const dlg = exportDialog();
  await dlg
    .getByRole("group", { name: "Save to" })
    .getByRole("button", { name: "Gallery" })
    .click();
  // every frame written, the file not stored yet (the runner retrying its upload): what the poll answers
  let hold = true;
  await page.route(/\/api\/v1\/studio\/media-jobs\/[^/]+$/, async (route) => {
    const r = await route.fetch();
    const job = await r.json();
    if (!hold) return route.fulfill({ response: r, json: job });
    const total = job.progress?.total || 49;
    await route.fulfill({
      response: r,
      json: { ...job, status: "running", progress: { ...job.progress, frames: total, total } },
    });
  });
  await dlg.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dlg.getByText("Saving", { exact: true })).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Stop" })).toBeVisible();
  hold = false;
  await expect(dlg.getByText("Exported")).toBeVisible({ timeout: 60_000 });
  await page.unroute(/\/api\/v1\/studio\/media-jobs\/[^/]+$/);
});
