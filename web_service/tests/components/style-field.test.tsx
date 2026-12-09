// @vitest-environment jsdom
// A song's style as Tags or Text (components/create/prompt.tsx StyleField; RedesignCreateDeep CD3b, CD3c): the auto
// choice, a pick by hand holding until the value is set from outside, Tags off on a line break, the conversions and
// the count from 90% of the max.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { StyleField, styleAsText, textToTags } from "@/components/create/prompt";

beforeAll(() => {
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
});
afterEach(cleanup);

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
    expect(screen.getByText("3712 / 4000")).toBeTruthy();
  });
});
