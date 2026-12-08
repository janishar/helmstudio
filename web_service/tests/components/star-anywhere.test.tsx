// @vitest-environment jsdom
// Star anywhere (alpha.12 row 5, docs/mock/ContextMenus.dc.html frame 29): the shared Star / Unstar row (take.star)
// from a take's own starred or the one known here, setting what its label says; S on Pick; ★ and S in full screen.
// Magic's, the Timeline's and the Assistant's rows: their menu tests (magic-studio, context-menus-places,
// assistant-media).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import reviewFixture from "../../../contracts/fixtures/http/BatchReview.valid.2.json";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { FullScreen } from "@/components/media";
import { Review } from "@/components/pipelines/review";
import { starItem, takeGroups } from "@/components/take/dialogs";
import { peekTake, remember } from "@/lib/take-cache";
import { answer, take } from "./helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/pipelines/pipelines", () => ({
  followBatch: () => () => undefined,
  StateChip: () => null,
}));
vi.mock("@/components/pipelines/memory", () => ({
  useMemory: () => ({ list: null, error: "", load: () => undefined }),
  MemoryDialog: () => null,
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
});
afterEach(() => {
  act(() => closeMenu());
  cleanup();
  vi.restoreAllMocks();
});

type Take = S<"Take">;
/** PATCH answers the take starred as asked (or fails); every body sent is kept. */
const patches = (fail = false) => {
  const sent: { id: string; body: unknown }[] = [];
  answer("PATCH", {
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      sent.push({ id, body: init.body });
      return fail
        ? { status: 500, error: { detail: "Down" } }
        : { data: take({ id, starred: (init.body as { starred: boolean }).starred }) };
    },
  });
  return sent;
};

describe("the shared Star row", () => {
  it("reads the take's own starred, else the one known here; unknown is Star and fetched", () => {
    const get = answer("GET", {});
    expect(starItem({ id: "s1", starred: true }).label).toBe("Unstar");
    remember([take({ id: "s2", starred: true })]);
    expect(starItem({ id: "s2" }).label).toBe("Unstar");
    const s3 = starItem({ id: "s3" });
    expect([s3.id, s3.label, s3.keys]).toEqual(["take.star", "Star", undefined]);
    expect(get).toHaveBeenCalledTimes(1); // s3 only: s2 was known
  });

  it("sets what its label says and remembers the answer; a failure is said", async () => {
    const sent = patches();
    starItem({ id: "s4", starred: true }).onPick!();
    await waitFor(() => expect(peekTake("s4")?.starred).toBe(false));
    expect(sent).toEqual([{ id: "s4", body: { starred: false } }]);
    vi.restoreAllMocks();
    patches(true);
    const onError = vi.fn();
    starItem({ id: "s5", starred: false }, { onError }).onPick!();
    await waitFor(() => expect(onError).toHaveBeenCalledWith("Down"));
  });

  it("takeGroups puts it under Organise, with the key asked for", () => {
    const g = takeGroups({ id: "s6", starred: false }, { starKeys: "S" });
    expect(g.organise.map((x) => [x.id, x.label, x.keys])).toEqual([["take.star", "Star", "S"]]);
    expect(g.take.some((x) => x.id === "take.star")).toBe(false);
  });
});

describe("Pick (batch review)", () => {
  const review = reviewFixture as unknown as S<"BatchReview">;
  const first = review.items[0].candidates[0].take_id;
  const page = () =>
    render(
      <Review
        id={review.batch_id}
        initial={{ batch: batchFixture as unknown as S<"Batch">, review }}
      />,
    );

  it("a tile's menu: Unstar with S, before Download", () => {
    answer("GET", {});
    remember([take({ id: first, starred: true })]);
    page();
    fireEvent.contextMenu(screen.getAllByRole("button", { name: /^Take 1/ })[0], {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    const row = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((x) =>
      x.textContent?.startsWith("Unstar"),
    );
    expect(row?.querySelector("kbd")?.textContent).toBe("S");
  });

  it("S stars the focused take", async () => {
    answer("GET", {});
    remember([take({ id: first, starred: false })]);
    const sent = patches();
    page();
    fireEvent.keyDown(document.body, { key: "s" });
    await waitFor(() => expect(sent).toEqual([{ id: first, body: { starred: true } }]));
  });
});

describe("full screen ★ (G11)", () => {
  const t = {
    id: "f1",
    kind: "image",
    url: "/files/u/a.png",
    title: "Fox",
    starred: false,
  } as Take;

  it("between the counter and ⋯: a click stars it, S unstars it, the list hears both", async () => {
    const sent = patches();
    const onStar = vi.fn();
    render(
      <FullScreen take={t} pos="12 / 48" onMenu={vi.fn()} onStar={onStar} onClose={vi.fn()} />,
    );
    const btns = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(btns.slice(btns.indexOf("Star"))).toEqual(["Star", "More", "Close full screen"]);
    fireEvent.click(screen.getByRole("button", { name: "Star" }));
    expect(screen.getByRole("button", { name: "Unstar" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Fox" }), { key: "s" });
    expect(screen.getByRole("button", { name: "Star" })).toBeTruthy();
    await waitFor(() => expect(onStar).toHaveBeenCalledTimes(2));
    expect(sent.map((x) => x.body)).toEqual([{ starred: true }, { starred: false }]);
  });

  it("a take with no starred (a Magic take) reads the one known here; a failure goes back and says so", async () => {
    remember([take({ id: "f2", starred: true })]);
    patches(true);
    const bare = { id: "f2", kind: "video", url: "/files/u/a.mp4", title: "Take 2" } as Take;
    render(<FullScreen take={bare} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Unstar" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unstar" })).toBeTruthy();
  });
});
