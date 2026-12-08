// @vitest-environment jsdom
// Alpha.13 row 1 (API 1.151): a plain rows text (Brushtale's narration) is a box per line with "Add line" and ×;
// a credits text keeps Role and Name with "Add credit".
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CodeTexts } from "@/components/create/code-form";
import { NEW_FORM, type CodeForm } from "@/lib/code";
import type { S } from "@/lib/api";

afterEach(cleanup);

const style = (texts: S<"CodeStyle">["texts"]) => ({ texts }) as S<"CodeStyle">;

function mount(s: S<"CodeStyle">, texts: CodeForm["texts"]) {
  const seen: { form?: CodeForm } = {};
  function Host() {
    const [form, setForm] = useState<CodeForm>({ ...NEW_FORM, texts });
    seen.form = form;
    return <CodeTexts style={s} form={form} setForm={setForm} />;
  }
  render(<Host />);
  return seen;
}

describe("a rows text", () => {
  it("narration: one box per line, Add line, ×; no Role or Name", () => {
    const s = style([{ name: "narration", label: "Narration", max: 120, rows: 2 }]);
    const seen = mount(s, { narration: [["", "Night came: the river slept."]] });
    expect(screen.queryByPlaceholderText("Role")).toBeNull();
    const one = screen.getByRole("textbox", { name: "Narration 1" }) as HTMLInputElement;
    expect(one.value).toBe("Night came: the river slept.");
    fireEvent.click(screen.getByRole("button", { name: "Add line" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Narration 2" }), {
      target: { value: "Dawn." },
    });
    expect(screen.queryByRole("button", { name: "Add line" })).toBeNull(); // at its 2 rows
    fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
    expect(seen.form!.texts.narration).toEqual([["", "Dawn."]]);
  });
  it("credits keep Role and Name, Add credit", () => {
    const s = style([{ name: "credits", label: "Credits", max: 120, rows: 60, credits: true }]);
    mount(s, { credits: [["Music", "Ines"]] });
    expect((screen.getByRole("textbox", { name: "Credits 1, role" }) as HTMLInputElement).value).toBe(
      "Music",
    );
    expect(screen.getByRole("textbox", { name: "Credits 1, name" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add credit" })).toBeTruthy();
  });
});
