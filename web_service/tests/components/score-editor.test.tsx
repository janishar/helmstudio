// @vitest-environment jsdom
// Plan 69 phase 5: the Score editor (docs/mock/RedesignTakeDialogs.dc.html G19) and the take's Edit score…
// (ContextMenus 32): Sections and Tempo follow the text, Tempo rewrites the `Q:` line, Render posts {abc, plan}, a
// refusal or the run's check reason shows under the editor; the row on YuE2 takes only, greyed "No score" without one.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { barEnd, checkReason, sectionsOf, tempoOf, withTempo } from "@/lib/score";
import { openTakeDialog, scoreItem, TakeDialogs } from "@/components/take/dialogs";
import { answer, audio } from "./helpers";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  act(() => openTakeDialog(null));
  cleanup();
  vi.restoreAllMocks();
});

const ABC = [
  "X:1",
  "T:Rain on the window",
  "M:4/4",
  "L:1/8",
  "Q:1/4=92",
  "K:Am",
  "%% [intro]",
  "V:Ins",
  "|: A,2E2 A2E2 :|",
  "% verse",
  "V:Vocal",
  "E2E2 D2C2 |",
  "P:pre chorus",
  "A2A2 G2E2 |",
].join("\n");

const made = (workflow_id: string, over: Partial<S<"Take">> = {}) =>
  audio(130, {
    title: "Rain on the window",
    sound: "music",
    made_with: {
      workflow_id,
      inputs: {},
      prompt: "x",
      seed: 31,
    } as unknown as S<"Take">["made_with"],
    ...over,
  });
const SCORE = { url: "/files/u/x/1.abc", bytes: 300, plan: "full" as const };

describe("score text", () => {
  it("Sections: % name, %% [name], P:name, title-cased, lines from 1", () => {
    expect(sectionsOf(ABC)).toEqual([
      { name: "Intro", line: 7 },
      { name: "Verse", line: 10 },
      { name: "Pre chorus", line: 13 },
    ]);
    expect(sectionsOf("%%MIDI program 1\n%\n% 1 bar\nX:1")).toEqual([]);
    expect(sectionsOf("% [Bridge]")).toEqual([{ name: "Bridge", line: 1 }]);
    // the same lines as studio's TestParseScore (api/studio/score_test.go): web and studio agree
    const sample =
      "%abc-2.1\n% made with seed 5, v2\n% verse\n%% [chorus]\n% [Bridge]\nP:pre chorus\n%%MIDI program 1\n%\n% 1 bar";
    expect(sectionsOf(sample)).toEqual([
      { name: "Verse", line: 3 },
      { name: "Chorus", line: 4 },
      { name: "Bridge", line: 5 },
      { name: "Pre chorus", line: 6 },
    ]);
  });

  it("Tempo: the first Q: line; set keeps its note length, or adds one before K:", () => {
    expect(tempoOf(ABC)).toBe(92);
    expect(tempoOf("Q:120\nQ:1/4=60")).toBe(120);
    expect(tempoOf("X:1\nK:C")).toBeNull();
    // plan 81 (AceMusic AM1f): "Bar 36 · 1:04" at 4/4, Q:1/4=136; 6/8 with a dotted-quarter beat; no tempo
    expect(Math.round(barEnd("M:4/4\nQ:1/4=136\nK:D", 36)!)).toBe(64);
    expect(barEnd("M:6/8\nQ:3/8=60\nK:C", 4)).toBe(8);
    expect(barEnd("M:4/4\nK:C", 4)).toBeNull();
    expect(tempoOf("Q:1/4=500")).toBeNull();
    expect(withTempo(ABC, 100).split("\n")[4]).toBe("Q:1/4=100");
    expect(withTempo("Q:92", 80)).toBe("Q:80");
    expect(withTempo("X:1\nK:C", 90)).toBe("X:1\nQ:1/4=90\nK:C");
  });

  it("a run's reason drops a leading score: ", () => {
    expect(checkReason("score: Bar 12: 5 beats")).toBe("Bar 12: 5 beats");
    expect(checkReason("Bar 12: 5 beats")).toBe("Bar 12: 5 beats");
  });
});

describe("Edit score…", () => {
  it("on a YuE2 take; greyed No score without one; none on another model", () => {
    const row = scoreItem(made("yue2", { score: SCORE }));
    expect(row && [row.id, row.label, row.off]).toEqual([
      "take.edit_score",
      "Edit score…",
      undefined,
    ]);
    const cover = scoreItem(made("yue2-cover", { score: SCORE }));
    expect(cover && cover.off).toBeUndefined();
    const off = scoreItem(made("yue2"));
    expect(off && off.off).toBe("No score");
    expect(scoreItem(made("minimax-music3"))).toBe(false);
    expect(scoreItem(made("ace-step"))).toBe(false);
  });
  it("an ACE Music take's in Create only (ContextMenus 36): greyed No score with Score first off", () => {
    expect(scoreItem(made("ace-music", { score: SCORE }))).toBe(false); // the Gallery's, as today
    const row = scoreItem(made("ace-music-retake", { score: SCORE }), true);
    expect(row && [row.id, row.off]).toEqual(["take.edit_score", undefined]);
    const off = scoreItem(made("ace-music"), true);
    expect(off && off.off).toBe("No score");
    expect(scoreItem(made("minimax-music3"), true)).toBe(false);
  });
});

const text = () => screen.getByLabelText<HTMLTextAreaElement>("Score (ABC)");

describe("the Score dialog", () => {
  function open(post: (body: unknown) => { status?: number; data?: unknown; error?: unknown }) {
    const t = made("yue2", { score: SCORE });
    answer("GET", {
      "/v1/studio/takes/{take_id}": () => ({ data: t }),
      "/v1/studio/takes/{take_id}/score": () => ({
        data: { abc: ABC, plan: "full", sections: sectionsOf(ABC), tempo: 92 },
      }),
      "/v1/studio/runs/{run_id}": () => ({
        data: { id: "r1", status: "failed", error: "score: Bar 12: 5 beats", progress: null },
      }),
    });
    const spy = answer("POST", { "/v1/studio/takes/{take_id}/score": (i) => post(i.body) });
    render(<TakeDialogs />);
    act(() => openTakeDialog({ score: t.id, title: t.title }));
    return { spy, dlg: screen.getByRole("dialog", { name: "Score" }) };
  }

  it("reads the score: the text, its Sections, Tempo, Plan, ≈ 2× the take", async () => {
    const { dlg } = open(() => ({}));
    await waitFor(() => expect(text().value).toBe(ABC));
    expect(within(dlg).getByText("Rain on the window · seed 31")).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Intro7" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Tempo").value).toBe("92");
    expect(within(dlg).getByRole("button", { name: "Full" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await waitFor(() => expect(within(dlg).getByText("≈ 4:20")).toBeTruthy());
    // typing a marker adds its Section
    fireEvent.change(text(), { target: { value: `${ABC}\n%% [outro]` } });
    expect(within(dlg).getByRole("button", { name: "Outro15" })).toBeTruthy();
  });

  it("Tempo rewrites the Q: line", async () => {
    open(() => ({}));
    await waitFor(() => expect(text().value).toBe(ABC));
    fireEvent.change(screen.getByLabelText("Tempo"), { target: { value: "104" } });
    expect(text().value.split("\n")[4]).toBe("Q:1/4=104");
  });

  it("Render posts {abc, plan}; a refusal shows under the editor and greys Render", async () => {
    const { spy, dlg } = open(() => ({ status: 422, error: { detail: "Score empty" } }));
    await waitFor(() => expect(text().value).toBe(ABC));
    fireEvent.click(within(dlg).getByRole("button", { name: "Melody" }));
    fireEvent.change(text(), { target: { value: "X:1" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Render" }));
    await waitFor(() => expect(within(dlg).getByRole("alert").textContent).toBe("Score empty"));
    expect(spy.mock.calls[0][1]).toMatchObject({ body: { abc: "X:1", plan: "melody" } });
    expect(
      (within(dlg).getByRole("button", { name: "Render" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // an edit clears it
    fireEvent.change(text(), { target: { value: "X:2" } });
    expect(within(dlg).queryByRole("alert")).toBeNull();
    // so does another Plan
    fireEvent.click(within(dlg).getByRole("button", { name: "Render" }));
    await waitFor(() => expect(within(dlg).getByRole("alert").textContent).toBe("Score empty"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Full" }));
    expect(within(dlg).queryByRole("alert")).toBeNull();
  });

  it("a run that fails its check: the reason under the editor, the dialog and text stay", async () => {
    const { dlg } = open(() => ({
      status: 202,
      data: { id: "r1", status: "queued", error: null, progress: null },
    }));
    await waitFor(() => expect(text().value).toBe(ABC));
    fireEvent.click(within(dlg).getByRole("button", { name: "Render" }));
    await waitFor(
      () => expect(within(dlg).getByRole("alert").textContent).toBe("Bar 12: 5 beats"),
      { timeout: 3000 },
    );
    expect(text().value).toBe(ABC);
    expect(dlg.hasAttribute("open")).toBe(true);
  });
});

describe("the Score dialog on an ACE Music take (AceMusic AM1g)", () => {
  it("no Plan; Seed (Random: -1); Download ▾ ABC · MIDI · MusicXML; Render a new take, ≈ half the take + 15 s", async () => {
    const t = made("ace-music", {
      score: {
        ...SCORE,
        midi: { url: "/files/u/x/1.mid", bytes: 9 },
        musicxml: { url: "/files/u/x/1.musicxml", bytes: 9 },
      },
    });
    answer("GET", {
      "/v1/studio/takes/{take_id}": () => ({ data: t }),
      "/v1/studio/takes/{take_id}/score": () => ({
        data: { abc: ABC, plan: "full", sections: sectionsOf(ABC), tempo: 92 },
      }),
    });
    const spy = answer("POST", {
      "/v1/studio/takes/{take_id}/score": () => ({ status: 422, error: { detail: "Score empty" } }),
    });
    render(<TakeDialogs />);
    act(() => openTakeDialog({ score: t.id, title: t.title }));
    const dlg = screen.getByRole("dialog", { name: "Score" });
    await waitFor(() => expect(text().value).toBe(ABC));
    expect(within(dlg).queryByRole("group", { name: "Plan" })).toBeNull();
    await waitFor(() => expect(within(dlg).getByText("≈ 1:20")).toBeTruthy());
    fireEvent.click(within(dlg).getByRole("button", { name: /^Download/ }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.textContent),
    ).toEqual(["ABC", "MIDI", "MusicXML"]);
    fireEvent.keyDown(menu, { key: "Escape" });
    fireEvent.click(within(dlg).getByRole("button", { name: /^Render/ }));
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][1]).toMatchObject({ body: { abc: ABC, seed: -1 } });
    expect((spy.mock.calls[0][1] as { body: object }).body).not.toHaveProperty("plan");
    fireEvent.change(within(dlg).getByLabelText("Seed"), { target: { value: "42" } });
    fireEvent.click(within(dlg).getByRole("button", { name: /^Render/ }));
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls[1][1]).toMatchObject({ body: { abc: ABC, seed: 42 } });
  });
});
