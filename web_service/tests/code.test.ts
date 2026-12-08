// Code shots in Create (lib/code.ts; docs/mock/CodeShots.dc.html frames 1-4): the cost line keeps the render time
// for long shots, Stills first's default and override, sets and rules, credits as "Role: Name", the body sent; Edit
// (plan 59 phase 4, frame 5): the take's form from its manifest, the style off, the body (a cleared text clears);
// Sound (plan 59 phase 6): what a style can make, the body, the cost, the step chip.
import { describe, expect, it } from "vitest";
import type { S } from "@/lib/api";
import {
  clipLength,
  NEW_FORM,
  chainedRuns,
  codeStepText,
  costText,
  editBody,
  editForm,
  editStyle,
  isCodeTake,
  type CodeManifest,
  creditLine,
  creditOf,
  durText,
  fixGuess,
  formText,
  formWhy,
  isCode,
  lengthText,
  LENGTHS,
  optionRules,
  pickOption,
  shotBody,
  styleOf,
  withStyle,
  soundFits,
  soundOf,
  soundText,
  stillTime,
  stillsOn,
  tokensText,
  type CodeForm,
} from "@/lib/code";

const style = (over: Partial<S<"CodeStyle">> = {}): S<"CodeStyle"> => ({
  pack: "code-styles",
  name: "cutline",
  version: "1.0.0",
  title: "Cutline",
  dim: "2d",
  for: "Titles",
  thumb_url: "/files/t.webp",
  options: [
    {
      name: "mode",
      type: "enum",
      label: "Mode",
      default: "Opening",
      enum: ["Opening", "End roll"],
      sets: { "End roll": { per_screen: 3 } },
    },
    {
      name: "per_screen",
      type: "int",
      label: "Per screen",
      default: 1,
      min: 1,
      max: 3,
      rules: [
        { when: "mode == 'Opening' && per_screen > 2", error: "Opening: at most 2 a screen" },
      ],
    },
  ] as S<"ParamSchema">[],
  inputs: [{ name: "logo", label: "Logo", accepts: "image", optional: true }],
  texts: [
    { name: "title", label: "Title", max: 80 },
    { name: "credits", label: "Credits", max: 120, rows: 60, credits: true },
  ],
  ...over,
});
const form = (over: Partial<CodeForm> = {}): CodeForm => ({
  ...NEW_FORM,
  prompt: "Titles",
  ...over,
});

describe("the cost line", () => {
  const c = (write_s: number, render_s: number, tokens: number): S<"RunPlanCode"> => ({
    write_s,
    render_s,
    tokens,
    budget: 300000,
    workers: 8,
    peak_gb: 4,
    fits: null,
  });
  it("shows the whole time up to 10 min of render", () => {
    expect(costText(c(90, 90, 90000))).toBe("≈ 3 min · 90k tokens");
    expect(costText(c(90, 600, 90000))).toBe("≈ 12 min · 90k tokens");
  });
  it("shows the render alone once it is over 10 min (owner: Keep render time)", () => {
    expect(costText(c(1200, 5700, 600000))).toBe("render ≈ 1 h 35 min · 600k tokens");
    expect(costText(c(90, 601, 1_000_000))).toBe("render ≈ 10 min · 1M tokens");
  });
  it("words times, lengths and tokens", () => {
    expect([durText(0.2), durText(45), durText(3600), durText(5400)]).toEqual([
      "1 s",
      "45 s",
      "1 h",
      "1 h 30 min",
    ]);
    expect([lengthText(12), lengthText(60), lengthText(90), lengthText(1200)]).toEqual([
      "12 s",
      "1 min",
      "1 min 30 s",
      "20 min",
    ]);
    // the Length popup's picks: 15 s between 10 s and 20 s (alpha.11)
    expect(LENGTHS.map(lengthText).slice(0, 5)).toEqual(["5 s", "10 s", "15 s", "20 s", "30 s"]);
    expect([tokensText(800), tokensText(41_400), tokensText(1_250_000)]).toEqual([
      "800",
      "41k",
      "1.3M",
    ]);
    expect([stillTime(0.5), stillTime(4), stillTime(75.25)]).toEqual(["0:00.5", "0:04", "1:15.3"]);
  });
});

describe("Stills first (owner point 5)", () => {
  it("is on for 3D and for shots over 20 s, off otherwise", () => {
    expect(stillsOn(form({ length: 20 }), style())).toBe(false);
    expect(stillsOn(form({ length: 21 }), style())).toBe(true);
    expect(stillsOn(form({ length: 5 }), style({ dim: "3d" }))).toBe(true);
  });
  it("a style's own default holds under 20 s, never over it", () => {
    expect(stillsOn(form({ length: 5 }), style({ stills_first: true }))).toBe(true);
    expect(stillsOn(form({ length: 5 }), style({ dim: "3d", stills_first: false }))).toBe(false);
    expect(stillsOn(form({ length: 30 }), style({ stills_first: false }))).toBe(true);
  });
  it("the toggle wins either way, and the body sends what is shown", () => {
    expect(stillsOn(form({ length: 600, stills: false }), style())).toBe(false);
    expect(stillsOn(form({ stills: true }), style())).toBe(true);
    expect(shotBody(style(), form({ length: 30 })).stills_first).toBe(true);
    expect(shotBody(style(), form({ length: 30, stills: false })).stills_first).toBe(false);
  });
});

describe("options", () => {
  it("a pick applies its sets; the user may change them after", () => {
    const f = pickOption(style(), form(), "mode", "End roll");
    expect(f.options).toEqual({ mode: "End roll", per_screen: "3" });
    expect(pickOption(style(), f, "per_screen", "2").options).toEqual({
      mode: "End roll",
      per_screen: "2",
    });
  });
  it("a broken rule blocks Generate with its words; values in range send as numbers", () => {
    const f = form({ options: { per_screen: "3" } });
    expect(optionRules(style(), f)).toEqual([
      { name: "per_screen", text: "Opening: at most 2 a screen" },
    ]);
    expect(formWhy(style(), f)).toBe("Opening: at most 2 a screen");
    expect(formWhy(style(), form({ options: { per_screen: "9" } }))).toMatch(/^Per screen: /);
    expect(shotBody(style(), form({ options: { per_screen: "2" } })).options).toEqual({
      mode: "Opening",
      per_screen: 2,
    });
  });
  it("a required input, then the prompt, are asked for", () => {
    const s = style({
      inputs: [{ name: "logo", label: "Logo", accepts: "image", optional: false }],
    });
    expect(formWhy(s, form())).toBe("Pick Logo");
    expect(formWhy(s, form({ inputs: { logo: "t1" } }))).toBeNull();
    expect(formWhy(style(), form({ prompt: "  " }))).toBe("Write a prompt");
    expect(formWhy(undefined, form())).toBe("No styles");
  });
});

describe("the body", () => {
  it("credits are Role: Name lines, empty ones left out; a line reads back", () => {
    const b = shotBody(
      style(),
      form({
        texts: {
          title: "  North Pier ",
          credits: [
            ["Directed by", "Mara Okafor"],
            ["", ""],
            ["", "Lin Hart"],
          ],
        },
      }),
      "s1",
    );
    expect(b.texts).toEqual({
      title: "North Pier",
      credits: ["Directed by: Mara Okafor", "Lin Hart"],
    });
    expect(b.session_id).toBe("s1");
    expect(creditLine(creditOf("Music: Ade Bello"))).toBe("Music: Ade Bello");
    expect(creditOf("Lin Hart")).toEqual(["", "Lin Hart"]);
  });
  it("a plain rows text (narration) keeps each line whole, \": \" and all; credits split (API 1.151)", () => {
    const narr = { name: "narration", label: "Narration", max: 120, rows: 6 };
    const s = style({ texts: [narr] });
    const line = "Night came: the river slept.";
    expect(formText([line, "Dawn."], narr)).toEqual([["", line], ["", "Dawn."]]);
    expect(formText(`${line}\n\nDawn.`, narr)).toEqual([["", line], ["", "Dawn."]]);
    expect(formText(["Music: Ines"], style().texts[1])).toEqual([["Music", "Ines"]]);
    const f = form({ texts: { narration: formText([line, " "], narr) } });
    expect(shotBody(s, f, null).texts).toEqual({ narration: [line] });
    expect(editBody(s, f, "").texts).toEqual({ narration: [line] });
    const m = { style: s, options: {}, texts: { narration: [line] } } as unknown as CodeManifest;
    expect(editForm(m, s).texts.narration).toEqual([["", line]]);
  });
  it("names the style with its version; a plan asks the cost only; no writer is the Assistant's", () => {
    const b = shotBody(
      style(),
      form({ prompt: "", seed: "7", width: 3840, height: 2160, fps: 60, length: 1200 }),
      null,
      true,
    );
    expect(b).toMatchObject({
      style: "code-styles/cutline@1.0.0",
      prompt: "plan",
      plan: true,
      seed: 7,
      width: 3840,
      height: 2160,
      fps: 60,
      length_s: 1200,
    });
    expect("writer" in b || "session_id" in b || "inputs" in b).toBe(false);
    expect(shotBody(style(), form({ writer: { provider: "p", model: "m" } })).writer).toEqual({
      provider: "p",
      model: "m",
    });
  });
});

describe("a code run", () => {
  const run = (code: Partial<S<"RunCode">>, progress?: Partial<S<"RunProgress">>) => ({
    code: {
      step: "write",
      round: 0,
      style: { pack: "code-styles", name: "cutline", version: "1.0.0" },
      tokens_in: 30000,
      tokens_out: 10000,
      budget: 300000,
      writer: null,
      ...code,
    } as S<"RunCode">,
    progress: (progress ?? null) as S<"RunProgress"> | null,
  });
  it("is a workflow with a code render node", () => {
    expect(isCode({ nodes: { render: { kind: "echo/code" } } } as never)).toBe(true);
    expect(isCode({ nodes: { r: { kind: "code/render" }, o: { kind: "output" } } } as never)).toBe(
      true,
    );
    expect(isCode({ nodes: { s: { kind: "echo/sample" } } } as never)).toBe(false);
    expect(isCode(null)).toBe(false);
  });
  it("its chips say a wait and the chunk being drawn", () => {
    expect(codeStepText(run({ step: "wait" }), "Preview", "preview")).toBe("Preview · waiting");
    expect(codeStepText(run({ step: "wait", round: 1 }), "Fixing", "fix")).toBe("Fixing · waiting");
    expect(
      codeStepText(
        run({ step: "render" }, { node: "render", step: 3, of: 9, chunk: { k: 2, of: 3 } }),
        "Rendering",
        "render",
      ),
    ).toBe("Rendering · chunk 2/3");
    expect(codeStepText(run({ step: "fix", round: 2 }), "Fixing", "fix")).toBe("Fixing");
  });
  it("guesses a fix at half a round's tokens", () => {
    expect(fixGuess(run({ round: 0 }).code)).toBe(20000);
    expect(fixGuess(run({ round: 1, tokens_in: 60000, tokens_out: 20000 }).code)).toBe(20000);
  });
});

describe("Edit (plan 59 phase 4)", () => {
  const m: CodeManifest = {
    width: 3840,
    height: 2160,
    fps: 60,
    duration_s: 12.04,
    dim: "2d",
    style: { pack: "code-styles", name: "cutline", version: "1.0.0" },
    options: { mode: "End roll", per_screen: 3 },
    options_schema: style().options,
    texts: { title: "North Pier", credits: ["Directed by: Mara Okafor", "Ade Bello"] },
  };

  it("starts from the take as it was made", () => {
    const s = editStyle(m, style());
    const f = editForm(m, s);
    expect([f.width, f.height, f.fps, f.length]).toEqual([3840, 2160, 60, 12]);
    expect(f.options).toEqual({ mode: "End roll", per_screen: "3" });
    expect(f.texts.credits).toEqual([
      ["Directed by", "Mara Okafor"],
      ["", "Ade Bello"],
    ]);
  });

  it("with the style off reads its fields from the take's own texts", () => {
    const s = editStyle(m);
    expect(s.title).toBe("cutline");
    expect(s.options.map((p) => p.name)).toEqual(["mode", "per_screen"]);
    expect(s.texts).toEqual([
      { name: "title", label: "Title", max: 2000 },
      { name: "credits", label: "Credits", max: 200, rows: 200 },
    ]);
  });

  it("sends every text (an emptied one clears), the change only when there is one", () => {
    const s = editStyle(m, style());
    const f = editForm(m, s);
    const cleared = { ...f, texts: { ...f.texts, title: "  " } };
    const rerender = editBody(s, cleared, " ");
    expect(rerender).not.toHaveProperty("change");
    expect(rerender.texts).toEqual({
      title: "",
      credits: ["Directed by: Mara Okafor", "Ade Bello"],
    });
    expect(rerender).toMatchObject({
      width: 3840,
      fps: 60,
      length_s: 12,
      options: { per_screen: 3 },
    });
    expect(editBody(s, f, " end on the logo ", true)).toMatchObject({
      change: "end on the logo",
      plan: true,
    });
  });

  it("knows a code take by its code, else its workflow (a Timeline take)", () => {
    expect(isCodeTake({ code: { run_id: "r" } })).toBe(true);
    expect(isCodeTake({ workflow_id: "code-shot" })).toBe(true);
    expect(isCodeTake({ made_with: { workflow_id: "qwen-image" } })).toBe(false);
    expect(isCodeTake({})).toBe(false);
  });
});

describe("Sound (plan 59 phase 6)", () => {
  const both = style({ sound: ["music", "effects"] });
  const music = style({ sound: ["music"] });
  const none = style();
  it("offers what the style can make; a pick it can't is sent as the most it can", () => {
    expect([
      soundFits("music_effects", both),
      soundFits("music_effects", music),
      soundFits("music", none),
    ]).toEqual([true, false, false]);
    expect([soundOf("music_effects", music), soundOf("music", none), soundOf("off", both)]).toEqual(
      ["music", "off", "off"],
    );
    expect([soundText("off"), soundText("music_effects")]).toEqual(["No sound", "Music + effects"]);
  });
  it("is sent only when on; off is the default", () => {
    expect(shotBody(both, form()).sound).toBeUndefined();
    expect(shotBody(both, form({ sound: "music_effects" })).sound).toBe("music_effects");
    expect(shotBody(music, form({ sound: "music_effects" })).sound).toBe("music");
    expect(shotBody(none, form({ sound: "music" })).sound).toBeUndefined();
  });
  it("adds its runs to the whole time; the step chip counts them", () => {
    const c = {
      write_s: 90,
      render_s: 90,
      tokens: 90000,
      budget: 300000,
      workers: 8,
      peak_gb: 4,
      fits: null,
    };
    expect(costText({ ...c, sound_s: 120 })).toBe("≈ 5 min · 90k tokens");
    const r = {
      code: {
        step: "sound",
        round: 0,
        style: { pack: "p", name: "n", version: "1" },
        tokens_in: 0,
        tokens_out: 0,
        budget: 0,
        writer: null,
        sound: "music",
      } as S<"RunCode">,
      progress: {
        node: "render",
        step: 1,
        of: 2,
        phase: "Sound 1/2",
        phase_id: "sound",
      } as S<"RunProgress">,
    };
    expect(codeStepText(r, "Sound", "sound")).toBe("Sound 1/2");
  });
  it("its chained runs are known from the session's shots", () => {
    const runs = [{ code: { sound_runs: ["m", "e"] } }, { code: undefined }, {}] as never;
    expect([...chainedRuns(runs)]).toEqual(["m", "e"]);
    expect(chainedRuns(null).size).toBe(0);
  });
  it("an Edit sends it only when changed", () => {
    expect(editBody(none, form(), "").sound).toBeUndefined();
    expect(editBody(none, form(), "", false, "off").sound).toBe("off");
  });
});

describe("the default style (alpha.11 row 18 review)", () => {
  it("no pick takes the first; its pack off later is Style is off, never the next pack's", () => {
    const first = style({ pack: "code-styles", name: "cutline" });
    const other = style({ pack: "aaa-styles", name: "paper", title: "Paper" });
    expect(withStyle(null, NEW_FORM)).toBe(NEW_FORM);
    const f = withStyle([first, other], NEW_FORM);
    expect(f.style).toBe("code-styles/cutline");
    expect(withStyle([other], f)).toBe(f); // a pick is never replaced
    expect(styleOf([first, other], f)).toBe(first);
    expect(styleOf([other], f)).toBeUndefined(); // the pack went off: none, so "Style is off"
    expect(styleOf([other], NEW_FORM)).toBeUndefined();
  });
});

describe("Free's Under (alpha.11 row 20)", () => {
  it("makes the shot as long as the clip, in whole seconds from 2 s to 20 min", () => {
    expect(clipLength(3.04)).toBe(3);
    expect(clipLength(7.6)).toBe(7);
    expect(clipLength(0.5)).toBe(2);
    expect(clipLength(3600)).toBe(1200);
  });
});
