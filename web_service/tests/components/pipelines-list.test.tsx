// @vitest-environment jsdom
// The Pipelines list (components/pipelines/pipelines.tsx; docs/mock/Pipelines.dc.html): card tags led by the agent
// nodes ("No agent nodes"), the aside's slug · version · author · date line and its (i) naming the running batch, the
// 4 newest batches until All batches, Retry failed on a batch with failed rows, and Open collection on a done one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import pipelineFixture from "../../../contracts/fixtures/http/Pipeline.valid.1.json";
import agentsFixture from "../../../contracts/fixtures/http/Pipeline.valid.3.json";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import { Pipelines } from "@/components/pipelines/pipelines";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/shell", () => ({ useUser: () => ({ name: "Ada" }) }));
// an unfinished batch is followed live: a stream that never speaks
vi.stubGlobal(
  "EventSource",
  class {
    addEventListener() {}
    close() {}
  },
);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const plain = pipelineFixture as unknown as S<"Pipeline">;
const agents = agentsFixture as unknown as S<"Pipeline">;
const base = batchFixture as unknown as S<"Batch">;
const batch = (i: number, over: Partial<S<"Batch">> = {}): S<"Batch"> => ({
  ...base,
  id: `00000000-0000-4000-8000-00000000000${i}`,
  title: `Batch ${i}`,
  status: "done",
  counts: { ...base.counts, waiting: 0, failed: 0 },
  ...over,
});

function show(batches: S<"Batch">[], tab: "pipelines" | "batches" = "pipelines") {
  return render(
    <Pipelines
      initial={{ batches, next_cursor: null }}
      pipelines={[plain, agents]}
      workflows={[]}
      tab={tab}
    />,
  );
}

describe("Pipelines list (plan 62 P8: P1, P2, PD1)", () => {
  it("a card's facts line leads with the agent nodes, its chain ends in Out, no batches says so", () => {
    answer("GET", {});
    show([]);
    const cards = screen.getAllByRole("button", { name: /, version \d+$/ });
    const text = cards.map((c) => c.textContent ?? "");
    expect(text.some((t) => t.includes("No agent nodes"))).toBe(true);
    expect(text.some((t) => /\d+ agent nodes?/.test(t))).toBe(true);
    expect(text.every((t) => !/steps?\b|gates? ·/.test(t))).toBe(true);
    expect(text.some((t) => t.includes("›Out"))).toBe(true);
  });

  it("the aside: title, version, author, chain, models and remote calls", async () => {
    answer("GET", {});
    show([]);
    const aside = screen.getByRole("complementary", { name: "Selected pipeline" });
    await waitFor(() => expect(aside.textContent).toMatch(/Fox at nightv3Ada · /));
    expect(aside.textContent).toContain("Remote calls");
    expect(aside.textContent).toContain("Edits change new batches only");
  });

  it("Batches: every batch, state chips with counts that filter", () => {
    answer("GET", {});
    show(
      [1, 2, 3, 4, 5, 6].map((i) => batch(i, i === 6 ? { status: "running" } : {})),
      "batches",
    );
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 6);
    fireEvent.click(screen.getByRole("button", { name: "Running · 1" }));
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 1);
    fireEvent.click(screen.getByRole("tab", { name: "Pipelines" }));
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("retries a batch's failed rows from its row's one main button", async () => {
    const failed = batch(1, {
      status: "paused",
      counts: { ...base.counts, waiting: 0, failed: 2 },
    });
    const rows = [1, 2, 3].map((row) => ({ row, status: row === 2 ? "succeeded" : "failed" }));
    const get = answer("GET", {
      "/v1/studio/batches/{batch_id}/rows": () => ({ data: { rows, next_cursor: null } }),
      "/v1/studio/batches/{batch_id}": () => ({ data: { ...failed, status: "running" } }),
    });
    const post = answer("POST", {
      "/v1/studio/batches/{batch_id}/rows/{row}/retry": () => ({ status: 202, data: {} }),
    });
    show([failed, batch(2)], "batches");
    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await waitFor(() => expect(screen.getByText("Running")).toBeTruthy());
    const retried = post.mock.calls.map(
      (c) => (c[1] as { params: { path: { row: string } } }).params.path.row,
    );
    expect(retried).toEqual(["1", "3"]);
    expect(get).toHaveBeenCalledWith("/v1/studio/batches/{batch_id}/rows", expect.anything());
    // a done batch with no failed rows has no Retry failed
    expect(screen.getAllByRole("button", { name: "Retry failed" })).toHaveLength(1);
  });

  it("one main button by state: Open collection when done, Pick · N when waiting, ~N min when running", () => {
    answer("GET", {});
    const started = new Date(Date.now() - 4 * 60_000).toISOString();
    show(
      [
        batch(1),
        batch(2, { status: "waiting", counts: { ...base.counts, waiting: 3, failed: 0 } }),
        batch(3, {
          status: "running",
          started_at: started,
          counts: {
            total: 4,
            queued: 1,
            running: 1,
            waiting: 0,
            succeeded: 2,
            failed: 0,
            cancelled: 0,
          },
        }),
      ],
      "batches",
    );
    const [done, waiting, running] = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(within(done).getByRole("link", { name: "Open collection" }).getAttribute("href")).toBe(
      `/gallery?batch=${batch(1).id}`,
    );
    expect(within(waiting).getByRole("link", { name: "Pick · 3" }).getAttribute("href")).toBe(
      `/pipelines/batches/${batch(2).id}/review`,
    );
    expect(running.textContent).toContain("~4 min");
  });
});
