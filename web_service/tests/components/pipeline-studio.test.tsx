// @vitest-environment jsdom
// A pipeline's Studio view (docs/mock/Pipeline.dc.html; owner's Q2, Q3): steps run as ordinary runs in the
// pipeline's own session, the take picked from a step's results goes into the next step's bound input, and the
// aside's memory controls are for admins only.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import echoFixture from "../../../contracts/fixtures/http/Workflow.valid.1.json";
import hostsFixture from "../../../contracts/fixtures/http/HostList.valid.2.json";
import { HostControls, PipelineStudio, ViewSwitch } from "@/components/pipelines/studio";
import { api, type S } from "@/lib/api";
import type { PDoc } from "@/lib/pipeline";
import { currentStep, saveStudio, sourceStep, stepRaws, takeBinds } from "@/lib/pipeline-studio";
import { fields } from "@/lib/workflow";
import { answer, take } from "./helpers";

let roles: string[] = [];
vi.mock("@/components/shell", () => ({ useUser: () => ({ name: "Ada", roles }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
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
  localStorage.clear();
  roles = [];
});

const echo = echoFixture as unknown as S<"Workflow">;
const hosts = (hostsFixture as unknown as S<"HostList">).hosts;
const SID = "11111111-1111-4111-8111-111111111111";
const doc: PDoc = {
  title: "Two echoes",
  nodes: {
    inputs: { kind: "inputs", inputs: [{ name: "prompt", type: "Text" }] },
    a: { kind: "step", workflow: "echo", seeds: 2, bind: { "prompt.text": "$prompt" } },
    pick: { kind: "gate", takes: "a" },
    b: { kind: "step", workflow: "echo", bind: { "echo.refs": "pick.picked" } },
    out: { kind: "output", from: "b.takes", collection: "x" },
  },
  edges: [
    ["inputs", "a"],
    ["a", "pick"],
    ["pick", { pass: "b", fail: "a", max: 2 }],
    ["b", "out"],
  ],
} as PDoc;

const run = (id: string, status: S<"Run">["status"] = "succeeded") =>
  ({
    id,
    session_id: SID,
    workflow_id: "echo",
    status,
    attempt: 1,
    outputs: [],
  }) as unknown as S<"Run">;

describe("the step plan", () => {
  it("passes the gate's pick of step 1 into step 2's rows", () => {
    expect(sourceStep(doc, "pick.picked")).toBe("a");
    expect(sourceStep(doc, "$prompt")).toBeNull();
    expect(takeBinds(doc, "b")).toEqual({ "echo.refs": "a" });
    const raws = stepRaws(doc, "b", echo, fields(echo), { a: "t1" });
    expect(raws["echo.refs"]).toEqual([{ image: { take_id: "t1" } }]);
  });
  it("opens step 1, then step 2 once step 1 ran, waiting for a pick", () => {
    expect(currentStep(doc, { session: null, steps: {} })).toBe("a");
    expect(currentStep(doc, { session: SID, steps: { a: { runs: ["r1"] } } })).toBe("b");
  });
});

function studio(admin = false) {
  roles = admin ? ["admin"] : [];
  return render(
    <PipelineStudio
      pipelineId="p1"
      doc={doc}
      workflows={[echo]}
      titles={{ echo: "Echo" }}
      hosts={null}
      head={null}
      onAddStep={() => undefined}
    />,
  );
}

describe("PipelineStudio", () => {
  it("runs step 1 as ordinary runs, one per seed, in a new session of the pipeline", async () => {
    const runs: unknown[] = [];
    answer("GET", {
      "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [] } }),
      "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    });
    answer("POST", {
      "/v1/studio/sessions": () => ({ status: 201, data: { id: SID, title: "Two echoes" } }),
      "/v1/studio/sessions/{session_id}/runs": ({ body }) => {
        runs.push(body);
        return { status: 202, data: run(`r${runs.length}`, "queued") };
      },
      "/v1/studio/runs/plan": () => ({ data: { host: null, peak_gb: null, reason: "x" } }),
    });
    studio();
    const cards = screen.getByLabelText("Pipeline steps");
    // PD5: a step is a chip; its state is its tip, its right-click the step menu
    expect(within(cards).getByTitle("Waiting for you to pick an image")).toBeTruthy();
    fireEvent.contextMenu(within(cards).getAllByRole("button")[0], {
      button: 2,
      clientX: 5,
      clientY: 5,
    });
    expect(
      within(screen.getByRole("menu"))
        .getAllByRole("menuitem")
        .map((m) => m.querySelector(".lb")!.textContent),
    ).toEqual(["Run"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(
      within(screen.getByRole("form", { name: "Composer" })).getByRole("button", {
        name: "Run step 1",
      }),
    );
    await waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[0]).toMatchObject({ workflow_id: "echo" });
    expect(JSON.parse(localStorage.getItem("pipeline-studio:p1")!)).toMatchObject({
      session: SID,
      steps: { a: { runs: ["r2", "r1"] } },
    });
  });

  it("lays the aside out as PD5 draws: references counted in the heading, text chips, one setting a row", () => {
    answer("GET", {
      "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [] } }),
      "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    });
    studio();
    const aside = within(screen.getByRole("complementary", { name: "Memory and step settings" }));
    const refs = aside
      .getAllByRole("heading", { level: 2 })
      .find((h) => /References/.test(h.textContent!))!;
    expect(refs.textContent).toMatch(/· 0\/\d+$/);
    expect(aside.getByRole("button", { name: "Add from gallery" }).className).toContain("chip");
    expect(aside.getByRole("button", { name: "Upload" }).textContent).toBe("Upload");
    expect(aside.queryByText(/Drop or paste/)).toBeNull();
    // one setting a row: the tiles' grid has one column
    const grid = aside.getAllByRole("button", { expanded: false })[0].closest(".grid")!;
    expect(grid.className).toContain("grid-cols-1");
  });

  it("passes the take picked from step 1 to step 2", async () => {
    saveStudio("p1", { session: SID, steps: { a: { runs: ["r1", "r2"] } } });
    const t1 = take({ run_id: "r1", made_with: { seed: 42 } as S<"MadeWith"> });
    const t2 = take({ run_id: "r2", made_with: { seed: 43 } as S<"MadeWith"> });
    const sent: S<"RunRequest">[] = [];
    answer("GET", {
      "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [run("r1"), run("r2")] } }),
      "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [t1, t2] } }),
    });
    answer("POST", {
      "/v1/studio/sessions/{session_id}/runs": ({ body }) => {
        sent.push(body as S<"RunRequest">);
        return { status: 202, data: run("r3", "queued") };
      },
      "/v1/studio/runs/plan": () => ({ data: { host: null, peak_gb: null, reason: "x" } }),
    });
    studio();
    const grid = await screen.findByRole("group", { name: "Pick one image to use" });
    const go = screen.getByRole("button", { name: "Run step 2" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.click(within(grid).getByRole("button", { name: "Take, seed 43" }));
    expect(screen.getByText("References · take seed 43")).toBeTruthy();
    fireEvent.click(go);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].inputs?.["echo.refs"]).toEqual([{ image: { take_id: t2.id } }]);
  });
});

describe("the memory chip's host controls (PD5)", () => {
  it("gives admins what stays after the queue, ticked, and Unload all", async () => {
    roles = ["admin"];
    const put = vi.spyOn(api, "PUT").mockResolvedValue({
      data: { ...hosts[0].admin!.settings!, after_run: "unload" },
      response: new Response(null, { status: 200 }),
    } as never);
    const post = answer("POST", {
      "/v1/studio/admin/hosts/{host}/unload": () => ({
        status: 202,
        data: { host: "mac", requests: [] },
      }),
    });
    render(<HostControls hosts={hosts} env="mlx" />);
    fireEvent.click(screen.getByLabelText("Unload everything"));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        "/v1/studio/admin/hosts/{host}/settings",
        expect.objectContaining({ body: expect.objectContaining({ after_run: "unload" }) }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Unload all" }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        "/v1/studio/admin/hosts/{host}/unload",
        expect.objectContaining({ body: { all: true } }),
      ),
    );
  });

  it("is nothing for others (Create's popover alone)", () => {
    const { container } = render(<HostControls hosts={hosts} env="mlx" />);
    expect(container.textContent).toBe("");
  });
});

describe("ViewSwitch", () => {
  it("links the execution view's Studio to the pipeline's Studio view", () => {
    render(<ViewSwitch view="graph" hrefs={{ studio: "/pipelines/p1?view=studio" }} />);
    expect(screen.getByRole("link", { name: "Studio" }).getAttribute("href")).toBe(
      "/pipelines/p1?view=studio",
    );
    expect(screen.getByRole("button", { name: "Graph" }).getAttribute("aria-pressed")).toBe("true");
  });
});
