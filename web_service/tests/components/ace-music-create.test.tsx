// @vitest-environment jsdom
// Plan 81 (docs/mock/AceMusic.dc.html AM1-AM1h): Create on ACE Music. Music opens on it, the model popup says Default
// and lists ACE Music Cover after it; one counter for Description + Lyrics against 4,096, Generate greyed over it;
// Advanced's one Sampling tile; Retake's Keep up to (Time | Bars) and its stage, greyed on another model's take.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import coreNodes from "../../../contracts/fixtures/registry/nodes.valid.json";
import aceWorkflows from "../../../contracts/fixtures/registry/ace-music.workflows.valid.json";
import aceNodes from "../../../contracts/fixtures/registry/ace-music.nodes.valid.json";
import { Create } from "@/components/create/create";
import type { S } from "@/lib/api";
import { answer, audio } from "./helpers";

vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: () => () => undefined,
}));

beforeAll(() => {
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const schemas = Object.fromEntries([...coreNodes.nodes, ...aceNodes.nodes].map((n) => [n.kind, n]));
const ws = aceWorkflows.workflows.map((w) => ({
  ...w,
  sound: "music",
  source: "template",
  node_schemas: schemas,
})) as unknown as S<"Workflow">[];

function serve(take?: S<"Take">) {
  answer("GET", {
    "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [] } }),
    "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    "/v1/studio/library": () => ({ data: { items: [] } }),
    "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/takes/{take_id}": () => ({ data: take }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
  });
}
const popOf = (label: string) => {
  const d = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find(
    (x) => x.getAttribute("aria-label") === label,
  );
  if (!d) throw new Error(`no popup ${label}`);
  return d;
};
const song = (workflow_id: string, over: Partial<S<"Take">> = {}) =>
  audio(130, {
    sound: "music",
    made_with: { workflow_id, inputs: {}, seed: 31 } as unknown as S<"Take">["made_with"],
    ...over,
  });

describe("Create on ACE Music (AceMusic AM1)", () => {
  it("opens on it, Default in the model popup, ACE Music Cover after it; one 4,096 counter greys Generate", async () => {
    serve();
    render(
      <Create initial={{ sessions: [], workflows: ws, sessionId: "s1", runs: [], takes: [] }} />,
    );
    const composer = await screen.findByRole("form", { name: "Composer" });
    const chip = await within(composer).findByRole("button", { name: "ACE Music" });
    // the Seed in the inspector's Shape only, never a composer tile (AM1)
    expect(within(composer).queryByText("Seed")).toBeNull();
    expect(screen.getByRole("region", { name: "Shape" }).textContent).toContain("Seed");
    fireEvent.click(chip);
    const rows = within(await waitFor(() => popOf("Model"))).getAllByRole("menuitemradio", {
      hidden: true,
    });
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/Default$/),
      "ACE Music Cover",
      "ACE Music Retake",
    ]);
    expect(rows[0].getAttribute("aria-checked")).toBe("true");
    // Description and Lyrics count together
    fireEvent.change(within(composer).getAllByRole("textbox")[0], {
      target: { value: "a".repeat(100) },
    });
    const lyrics = within(composer).getByRole("textbox", { name: "Lyrics" });
    fireEvent.change(lyrics, { target: { value: "b".repeat(3000) } });
    expect(within(composer).getByText("3,100 / 4,096")).toBeTruthy();
    fireEvent.change(lyrics, { target: { value: "b".repeat(4000) } });
    expect(within(composer).getByText("4,100 / 4,096").className).toContain("text-bad");
    expect(within(composer).getByText("Description + lyrics over 4,096")).toBeTruthy();
    expect(
      (within(composer).getByRole("button", { name: /Generate/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("Advanced: one Sampling tile, Auto, its popup's three stages; Custom once one is set (AM1h)", async () => {
    serve();
    render(
      <Create initial={{ sessions: [], workflows: ws, sessionId: "s1", runs: [], takes: [] }} />,
    );
    const tile = await screen.findByRole("button", { name: /^SamplingAuto/ });
    fireEvent.click(tile);
    const pop = screen.getByRole("group", { name: "Sampling" });
    expect(
      within(pop)
        .getAllByRole("slider")
        .map((s) => s.id),
    ).toEqual(["f-song-plan_temperature", "f-song-score_temperature", "f-song-music_temperature"]);
    fireEvent.change(within(pop).getAllByRole("slider")[2], { target: { value: "0.9" } });
    expect(tile.textContent).toContain("Custom");
    fireEvent.click(within(pop).getByRole("button", { name: "Reset" }));
    expect(tile.textContent).toContain("Auto");
  });

  it("Retake (AM1f): Keep up to by Time or Bars on its stage; another model's take greyed", async () => {
    const mine = song("ace-music");
    serve(mine);
    answer("POST", {
      "/v1/studio/takes/{take_id}/use": () => ({
        data: {
          workflow_id: "ace-music-retake",
          inputs: { "retake.source": { take_id: mine.id } },
        },
      }),
    });
    render(
      <Create
        use={{ take: mine.id, workflow: "ace-music-retake" }}
        initial={{ sessions: [], workflows: ws, sessionId: "s1", runs: [], takes: [mine] }}
      />,
    );
    const keep = await screen.findByRole("slider", { name: "Keep up to" });
    fireEvent.change(keep, { target: { value: "64" } });
    const composer = screen.getByRole("form", { name: "Composer" });
    expect(within(composer).getByText("Keep up to 1:04")).toBeTruthy();
    fireEvent.click(within(composer).getByText("Keep up to 1:04"));
    const bars = within(popOf("Keep up to")).getByRole("button", { name: "Bars", hidden: true });
    expect(bars.getAttribute("title")).toBe("No score"); // Score first was off
  });

  it("Retake of another model's take: ACE Music takes only", async () => {
    const other = song("minimax-music3");
    serve(other);
    answer("POST", {
      "/v1/studio/takes/{take_id}/use": () => ({
        data: {
          workflow_id: "ace-music-retake",
          inputs: { "retake.source": { take_id: other.id } },
        },
      }),
    });
    render(
      <Create
        use={{ take: other.id, workflow: "ace-music-retake" }}
        initial={{ sessions: [], workflows: ws, sessionId: "s1", runs: [], takes: [other] }}
      />,
    );
    expect((await screen.findAllByText("ACE Music takes only")).length).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: /^Retake/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
