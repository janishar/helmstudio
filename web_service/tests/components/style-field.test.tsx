// @vitest-environment jsdom
// A song's style as Tags or Text (components/create/prompt.tsx StyleField; RedesignCreateDeep CD3b, CD3c): the auto
// choice, a pick by hand holding until the value is set from outside, Tags off on a line break, the conversions and
// the count from 90% of the max.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { StyleField, styleAsText, textToTags } from "@/components/create/prompt";
import { TextFields } from "@/components/create/form";
import type { Field as WfField } from "@/lib/workflow";

beforeAll(() => {
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let current = "";
function Field({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  const set = (x: string) => {
    current = x;
    setV(x);
  };
  return (
    <>
      <StyleField id="style" value={v} onChange={set} maxLength={4000} />
      {/* a value set from outside (Retry, Use these settings, the Assistant) */}
      <button type="button" onClick={() => set("lo-fi, piano")}>
        outside short
      </button>
      <button type="button" onClick={() => set("Verse\nChorus")}>
        outside lines
      </button>
    </>
  );
}

const btn = (name: string) => screen.getByRole("button", { name });
const isText = () => !!document.querySelector("textarea#style");

describe("styleAsText and textToTags", () => {
  it("chooses Text on a line break or over 300 characters", () => {
    expect(styleAsText("lo-fi, piano")).toBe(false);
    expect(styleAsText("a\nb")).toBe(true);
    expect(styleAsText("x".repeat(300))).toBe(false);
    expect(styleAsText("x".repeat(301))).toBe(true);
  });
  it("splits Text at the commas, trimmed, empties dropped", () => {
    expect(textToTags(" lo-fi ,piano,, rain ,")).toBe("lo-fi, piano, rain");
  });
});

describe("StyleField", () => {
  it("opens short one-line values in Tags, others in Text", () => {
    render(<Field initial="lo-fi, piano" />);
    expect(isText()).toBe(false);
    expect(btn("Tags").getAttribute("aria-pressed")).toBe("true");
    cleanup();
    render(<Field initial={"Warm pop,\nRhodes"} />);
    expect(isText()).toBe(true);
    cleanup();
    render(<Field initial={"x".repeat(301)} />);
    expect(isText()).toBe(true);
  });

  it("keeps the text exactly as typed, line breaks too", () => {
    render(<Field initial={"a\nb"} />);
    fireEvent.change(screen.getByPlaceholderText("Style"), { target: { value: " Intro:\n  soft ,, " } });
    expect(current).toBe(" Intro:\n  soft ,, ");
    expect(isText()).toBe(true);
  });

  it("turns Tags off while the text has a line break", () => {
    current = "Warm pop,\nRhodes";
    render(<Field initial={current} />);
    const tags = btn("Tags");
    expect(tags.getAttribute("aria-disabled")).toBe("true");
    expect(tags.getAttribute("title")).toBe("Line breaks");
    fireEvent.click(tags);
    expect(isText()).toBe(true);
    expect(current).toBe("Warm pop,\nRhodes");
  });

  it("converts: Text to Tags splits at commas, Tags to Text joins with ', '", () => {
    render(<Field initial="lo-fi" />);
    fireEvent.click(btn("Text"));
    expect(isText()).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("Style"), { target: { value: "lo-fi ,piano,, rain" } });
    fireEvent.click(btn("Tags"));
    expect(current).toBe("lo-fi, piano, rain");
    expect(btn("Remove piano")).toBeTruthy();
    fireEvent.click(btn("Text"));
    expect(current).toBe("lo-fi, piano, rain");
    expect((screen.getByPlaceholderText("Style") as HTMLTextAreaElement).value).toBe(
      "lo-fi, piano, rain",
    );
  });

  it("holds a pick by hand until the value is set from outside", () => {
    render(<Field initial="lo-fi" />);
    fireEvent.click(btn("Text"));
    // typing short text keeps the pick
    fireEvent.change(screen.getByPlaceholderText("Style"), { target: { value: "jazz" } });
    expect(isText()).toBe(true);
    // set from outside: chosen again
    fireEvent.click(btn("outside short"));
    expect(isText()).toBe(false);
    fireEvent.click(btn("outside lines"));
    expect(isText()).toBe(true);
  });

  it("a long paste into Tags opens Text with the text as pasted", () => {
    render(<Field initial="lo-fi" />);
    const input = screen.getByRole("textbox");
    fireEvent.paste(input, { clipboardData: { getData: () => "Intro: soft\nVerse: drums" } });
    expect(current).toBe("lo-fi, Intro: soft\nVerse: drums");
    expect(isText()).toBe(true);
  });

  it("shows the count from 3600 characters", () => {
    render(<Field initial={"x".repeat(3599)} />);
    expect(screen.queryByText("3599 / 4000")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Style"), { target: { value: "x".repeat(3712) } });
    // 8 px under the box, as before its wrapper became contents (the composer's gap is 12)
    expect(screen.getByText("3712 / 4000").className).toMatch(/(^| )-mt-1( |$)/);
  });

  it("grows to its text on first showing Text, and Expand shows (review: refs attach in tree order)", () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(500);
    render(<Field initial={"Intro\nVerse\nChorus"} />);
    const box = screen.getByPlaceholderText("Style") as HTMLTextAreaElement;
    expect(box.style.height).toBe("168px");
    expect(btn("Expand").className).not.toMatch(/opacity-0/);
  });

  it("grows on a toggle to Text with the same value", () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(100);
    render(<Field initial="lo-fi, piano" />);
    fireEvent.click(btn("Text"));
    expect((screen.getByPlaceholderText("Style") as HTMLTextAreaElement).style.height).toBe("100px");
  });

  it("measures again when its width changes", () => {
    let fire = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          fire = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    const h = vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(63);
    render(<Field initial={"a\nb\nc"} />);
    const box = screen.getByPlaceholderText("Style") as HTMLTextAreaElement;
    expect(box.style.height).toBe("63px");
    h.mockReturnValue(105);
    vi.spyOn(box, "clientWidth", "get").mockReturnValue(200);
    fire();
    expect(box.style.height).toBe("105px");
  });

  it("a long paste into Tags gives the Text box the focus, the caret at the end", async () => {
    render(<Field initial="lo-fi" />);
    const input = screen.getByRole("textbox");
    input.focus();
    fireEvent.paste(input, { clipboardData: { getData: () => "Intro: soft\nVerse: drums" } });
    const box = screen.getByPlaceholderText("Style") as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.selectionStart).toBe(box.value.length);
  });

  it("a turned-off Seg option is faded and does not light up on hover", () => {
    const css = readFileSync(`${process.cwd()}/app/globals.css`, "utf8").replace(/\s+/g, " ");
    expect(css).toContain('.seg :is(button, a)[aria-disabled="true"] { opacity: 0.5; cursor: default; }');
    expect(css).toContain('.seg :is(button, a)[aria-disabled="true"]:hover { color: var(--t2); }');
  });
});

// alpha.14 row 9: the Text box grows only into the composer's free space. jsdom has no layout, so the rule is held by
// its classes (checked live in Chromium at 1440x900 and 1200x650): the box is the composer's own flex item (its
// wrappers are `contents`, a nested column would not pass its floor up), gives way first (shrink-99), never under
// 2 lines (91 px with its bar and padding; the textarea 42 px), and scrolls inside; Expand always shows.
describe("StyleField height in the composer", () => {
  const styleField = (initial: string): WfField => ({
    key: "n.text",
    node: "n",
    nodeTitle: "Song",
    param: { name: "text", type: "text", max: 4000 } as WfField["param"],
    initial,
    canvas: false,
    model: false,
  });
  const fields = (initial: string) => (
    <form className="flex flex-col">
      <TextFields
        fields={[styleField(initial)]}
        raws={{}}
        errors={{}}
        onChange={() => {}}
        kind="music"
      />
    </form>
  );

  it("is the composer's own flex item: gives way first, 2 lines the least, scrolls inside", () => {
    render(fields("Intro\nVerse"));
    const box = screen.getByPlaceholderText("Style") as HTMLTextAreaElement;
    const item = box.parentElement!;
    expect(item.className).toMatch(/(^| )min-h-\[91px\]( |$)/);
    expect(item.className).toMatch(/(^| )shrink-\[99\]( |$)/);
    expect(box.className).toMatch(/(^| )min-h-\[42px\]( |$)/);
    expect(box.className).toMatch(/(^| )overflow-y-auto( |$)/);
    // every box between it and the form is `contents`
    for (let el = item.parentElement!; el.tagName !== "FORM"; el = el.parentElement!)
      expect(el.className).toBe("contents");
  });

  it("keeps the 8-line cap as its basis, the composer shrinks it below that", () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    render(fields("a\nb"));
    expect((screen.getByPlaceholderText("Style") as HTMLTextAreaElement).style.height).toBe(
      "168px",
    );
  });

  it("shows Expand while the text fits too", () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(0);
    render(fields("a\nb"));
    expect(btn("Expand").className).not.toMatch(/opacity-0/);
  });

  it("a prompt (not a song's style) keeps its own growing wrapper", () => {
    render(
      <TextFields
        fields={[styleField("a dog")]}
        raws={{}}
        errors={{}}
        onChange={() => {}}
        kind="sound"
      />,
    );
    expect(screen.getByPlaceholderText("Describe the sound").closest(".flex-1")).toBeTruthy();
  });
});
