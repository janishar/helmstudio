// Create's summary carries the form's errors as the user sees them (alpha.9; plan 18 §22.4): the owner's H3
// References form showed "Some settings are not valid" and each short audio row in red, while the Assistant saw none
// of it and set Length, LoRA, Steps and Seed instead. A preset or a value a missing add-on greys is refused with why.
import { describe, expect, it } from "vitest";
import { createTools, formErrors, type CreateCtx } from "@/components/create/assistant";
import { fitScreen, type Outcome } from "@/lib/assistant";
import { audio, field } from "./helpers";

const short = audio(1.8, { id: "6a31aaaa-0000-4000-8000-000000000001" });
const shorter = audio(0.9, { id: "6a31aaaa-0000-4000-8000-000000000002" });
const audios = field("generate", {
  name: "audios",
  label: "Audio",
  type: "rows",
  mention: "<Audio {n}>",
  item: { audio: { type: "media", accepts: ["audio"], trim: true, min_s: 2, max_s: 15 } },
} as never);
const lora = field("generate", {
  name: "lora",
  label: "LoRA",
  type: "enum",
  enum: ["none", "turbo"],
  default: "none",
});
const steps = field("generate", {
  name: "steps",
  label: "Steps",
  type: "int",
  min: 2,
  max: 50,
  default: 20,
});
const rows = [{ audio: { take_id: short.id } }, { audio: { take_id: shorter.id } }];
const TURBO_WHY = "Turbo Ref LoRA not downloaded";

function ctx(over: Partial<CreateCtx> = {}): CreateCtx {
  const raws: Record<string, unknown> = { "generate.audios": rows };
  return {
    workflow: {
      id: "minimax-h3-references",
      family: "minimax-h3",
      studio: {
        presets: {
          Turbo: { "generate.steps": 8, "generate.lora": "turbo" },
          Fast: { "generate.steps": 20 },
        },
      },
    },
    workflows: [],
    all: [audios, lora, steps],
    fields: [audios, lora, steps],
    raws,
    held: { ...raws },
    errors: { "generate.audios": "row 1: take 6a31… lasts 1.8 s; this input takes at least 2.0 s" },
    rules: [],
    formLines: ["Some settings are not valid: see the Inspector."],
    take: (id: string) => [short, shorter].find((t) => t.id === id),
    valueBlocks: { "generate.lora": { turbo: TURBO_WHY } },
    blocks: {},
    change: (k: string, v: unknown) => void (raws[k] = v),
    restore: () => undefined,
    takes: [],
    tiles: [],
    machines: [],
    picks: [],
    needs: [],
    handles: [],
    plan: { gb: null, host: null },
    media: "video",
    count: 1,
    view: "studio",
    ...over,
  } as unknown as CreateCtx;
}

describe("the form's errors in Create's summary", () => {
  it("names each field's line, each row's line and the form's own line", () => {
    expect(formErrors(ctx())).toEqual([
      {
        key: "generate.audios",
        field: "Audio",
        text: "row 1: take 6a31… lasts 1.8 s; this input takes at least 2.0 s",
      },
      {
        key: "generate.audios",
        field: "Audio",
        row: "<Audio 1>",
        text: "take “Take 1” lasts 1.8 s; this input takes at least 2.0 s",
      },
      {
        key: "generate.audios",
        field: "Audio",
        row: "<Audio 2>",
        text: "take “Take 2” lasts 0.9 s; this input takes at least 2.0 s",
      },
      { text: "Some settings are not valid: see the Inspector." },
    ]);
  });

  it("names the row a param rule breaks; a take still loading is not checked yet", () => {
    const c = ctx({
      errors: {},
      formLines: [],
      take: () => undefined,
      rules: [{ key: "generate.audios", text: "generate.audios[2].audio: needs a picture" }],
    });
    expect(formErrors(c)).toEqual([
      { key: "generate.audios", field: "Audio", row: "<Audio 2>", text: "needs a picture" },
    ]);
  });

  it("are the screen's own errors (API 1.118), with each field's value even at its default", () => {
    const spec = createTools(ctx());
    expect(spec.errors?.()).toEqual(formErrors(ctx()));
    const s = spec.summary() as Record<string, unknown>;
    expect(s.errors).toBeUndefined(); // a part of their own, not in fields
    const f = s.fields as Record<string, unknown>[];
    expect(f.find((x) => x.key === "generate.steps")).toMatchObject({ value: 20, default: true });
    expect(f.find((x) => x.key === "generate.lora")).toMatchObject({
      value: "none",
      default: true,
      greyed_options: { turbo: TURBO_WHY },
    });
    expect(s.presets).toEqual([
      { name: "Turbo", greyed: `${TURBO_WHY}: get it in Models, or pick another value` },
      { name: "Fast" },
    ]);
  });

  it("fitScreen keeps the errors whole and leaves a long part out whole, named in more", () => {
    const errors = formErrors(ctx()).map((e) => ({ where: "Create", ...e }));
    const takes = Array.from({ length: 400 }, (_, i) => ({ title: `take ${i}`.repeat(9) }));
    const s = fitScreen({
      route: "/",
      ids: {},
      roles: [],
      as_of: "2026-11-29T00:00:00Z",
      hidden: false,
      actions: [],
      errors,
      fields: { view: "studio", takes },
    } as never);
    expect(s.errors).toEqual(errors);
    expect(s.fields).toEqual({ view: "studio" });
    expect(s.more).toEqual([
      { part: "takes", what: "400 items", chars: JSON.stringify(takes).length },
    ]);
  });
});

describe("a preset or a value a missing add-on greys", () => {
  const run = (c: CreateCtx, name: string, args: Record<string, unknown>) =>
    createTools(c).actions[name](args, { progress: () => undefined }) as Outcome;

  it("the Turbo preset is refused with why and what to do; nothing changes", () => {
    const c = ctx();
    expect(run(c, "preset", { name: "turbo" })).toMatchObject({
      status: "failed",
      text: `Preset Turbo: ${TURBO_WHY}: get it in Models, or pick another value`,
    });
    expect(c.raws["generate.steps"]).toBeUndefined();
  });

  it("applies when the add-on is there (with references H3 runs it with the Turbo Ref LoRA)", () => {
    const c = ctx({ valueBlocks: {} });
    expect(run(c, "preset", { name: "Turbo" })).toMatchObject({
      status: "done",
      text: "Applied preset: Turbo",
    });
    expect(c.raws).toMatchObject({ "generate.steps": "8", "generate.lora": "turbo" });
  });

  it("change refuses the greyed LoRA value the same way", () => {
    expect(run(ctx(), "change", { key: "generate.lora", value: "turbo" })).toMatchObject({
      status: "failed",
      text: `LoRA: turbo · ${TURBO_WHY}: get it in Models, or pick another value`,
    });
  });
});
