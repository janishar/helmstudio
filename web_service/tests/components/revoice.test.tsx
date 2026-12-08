// @vitest-environment jsdom
// The Gallery's Revoice dialog (components/gallery/revoice.tsx; docs/mock/Revoice.dc.html): Find speakers as it
// opens, a row per speaker, Other sound and Both speak; the Voice pick (searchable; a library voice with no clip left
// out, a character's greyed with its reason);
// Run greyed Nothing to change; Give to ›; Run posts the RevoiceRequest, the steps follow the run, the result shows
// the sync line and each speaker's line; no speech found.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { why } from "./why";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { RevoiceDialog } from "@/components/gallery/revoice";
import type { S } from "@/lib/api";
import { answer, audio, take, video } from "./helpers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/gallery",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const src = video(5.2, 24, { title: "Fox at dusk" });
const made = video(5.2, 24, {
  title: "Fox at dusk · revoiced",
  made_with: { workflow_id: "echo-revoice" } as S<"MadeWith">,
});
const ready = (over: Partial<S<"SpeakerScan">> = {}): S<"SpeakerScan"> => ({
  state: "ready",
  take_id: src.id,
  separator: "htdemucs",
  max_speakers: 0,
  run_id: "scan1",
  duration_s: 5.2,
  speakers: [
    { id: "S1", label: "Speaker 1", spans: [{ start: 0, end: 1.7 }], seconds: 1.7 },
    { id: "S2", label: "Speaker 2", spans: [{ start: 2.3, end: 4.8 }], seconds: 2.5 },
  ],
  others: [{ start: 1.8, end: 2.3 }],
  overlaps: [{ start: 4.6, end: 4.8 }],
  background_db: -62,
  dialogue_db: -20,
  stems: { dialogue_url: "/files/u/x/d.m4a", background_url: "/files/u/x/b.m4a" },
  ...over,
});
const voice = (id: string, name: string, clip: boolean): S<"LibraryItem"> =>
  ({
    id,
    kind: "voice",
    group: clip ? "designed" : "preset",
    name,
    handle: null,
    text: "",
    images: [],
    thumb_url: null,
    version: 1,
    created_at: "",
    updated_at: "",
    voice: clip
      ? { source: "designed", clip: { take_id: "c1", in: 0, out: 6.6 } }
      : { source: "preset", family: "qwen3-tts" },
  }) as S<"LibraryItem">;
const run = (over: Partial<S<"Run">> = {}): S<"Run"> =>
  ({
    id: "run1",
    session_id: "s1",
    workflow_id: "echo-revoice",
    inputs: {},
    status: "queued",
    progress: null,
    error: null,
    outputs: [],
    host: "mac-studio",
    lane: "interactive",
    attempt: 1,
    created_at: "",
    started_at: null,
    finished_at: null,
    ...over,
  }) as S<"Run">;

/** studio: the scan (scanning first when `wait`), the voices, the run's polls, the new take. */
function serve(scan: S<"SpeakerScan">, wait = false) {
  const posts: { path: string; body: unknown }[] = [];
  answer("POST", {
    "/v1/studio/takes/{take_id}/speakers": (init) => {
      posts.push({ path: "speakers", body: init.body });
      return { status: 202, data: wait ? { ...ready(), state: "scanning", speakers: [] } : scan };
    },
    "/v1/studio/takes/{take_id}/revoice": (init) => {
      posts.push({ path: "revoice", body: init.body });
      return { status: 202, data: run() };
    },
  });
  answer("GET", {
    "/v1/studio/takes/{take_id}/speakers": () => ({ data: scan }),
    "/v1/studio/library": (init) =>
      (init.params as { query: { kind: string } }).query.kind === "voice"
        ? { data: { items: [voice("v1", "Narrator", true), voice("v2", "Ryan", false)] } }
        : { data: { items: [] } },
    "/v1/studio/runs/{run_id}": () => ({
      data: run({
        status: "succeeded",
        outputs: [
          { index: 0, key: "k", kind: "video", url: "/f", width: 1, height: 1, take_id: made.id },
        ],
        resolved: {
          texts: {
            "revoice.report": JSON.stringify({
              notes: [],
              timing: "exact",
              speakers: [{ speaker: "S1", match: 0.712 }],
            }),
          },
        } as S<"Resolved">,
      }),
    }),
    "/v1/studio/takes/{take_id}": () => ({ data: made }),
  });
  return posts;
}

const open = (t = src) => {
  const onMade = vi.fn();
  render(<RevoiceDialog take={t} onClose={vi.fn()} onMade={onMade} onShow={vi.fn()} />);
  return onMade;
};
const runBtn = () => screen.getByRole("button", { name: "Run" }) as HTMLButtonElement;
const menu = () => within(screen.getByRole("menu"));

describe("the Gallery take menu and tile", () => {
  async function menuOf(t: S<"Take">, workflows: string[]) {
    const { Gallery: G } = await import("@/components/gallery/gallery");
    answer("GET", {
      // API 1.122: revoice workflows are never listed; the menu asks for each by id
      "/v1/studio/workflows/{workflow_id}": ({ params }) => {
        const id = (params as { path: { workflow_id: string } }).path.workflow_id;
        return workflows.includes(id)
          ? { data: { id } }
          : { status: 404, error: { detail: "not found" } };
      },
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    });
    render(<G initial={{ takes: [t], next_cursor: null }} />);
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.contextMenu(screen.getByText(t.title, { selector: "b" }).closest("button")!);
    return within(await screen.findByRole("menu"));
  }

  it("Revoice… on a video with sound; greyed No sound in this take, No Revoice model: Models; none on an image", async () => {
    let m = await menuOf(video(4), ["echo-revoice"]);
    const row = m.getByRole("menuitem", { name: /Revoice…/ });
    expect(row.getAttribute("aria-disabled")).toBeNull();
    cleanup();
    m = await menuOf(
      video(4, 24, {
        video: { duration_s: 4, fps: 24, frames: 96, has_audio: false, poster_url: "/p.png" },
      }),
      ["echo-revoice"],
    );
    expect(why(m.getByRole("menuitem", { name: /Revoice…/ }))).toBe("No sound in this take");
    cleanup();
    m = await menuOf(audio(3), ["ltx-video"]);
    await waitFor(() =>
      expect(why(m.getByRole("menuitem", { name: /Revoice…/ }))).toBe("No Revoice model: Models"),
    );
    cleanup();
    m = await menuOf(take(), ["echo-revoice"]);
    expect(m.queryByRole("menuitem", { name: /Revoice…/ })).toBeNull();
  });

  it("the Revoiced mark on a tile made by a revoice workflow", async () => {
    const { Gallery: G } = await import("@/components/gallery/gallery");
    answer("GET", {});
    render(<G initial={{ takes: [made], next_cursor: null }} />);
    expect((await screen.findAllByLabelText("Revoiced")).length).toBeGreaterThan(0);
  });
});

describe("the Revoice dialog", () => {
  it("finds the speakers as it opens (polling a scan until ready), then a row per speaker", async () => {
    const posts = serve(ready(), true);
    open();
    expect(await screen.findByText("Finding speakers…")).toBeTruthy();
    expect(runBtn().disabled).toBe(true);
    await waitFor(() => expect(screen.getByLabelText("Speaker 1")).toBeTruthy(), { timeout: 3000 });
    expect(posts).toEqual([{ path: "speakers", body: {} }]);
    expect(screen.getByLabelText("Speaker 2").textContent).toContain("2.5 s");
    // G16: the Other lane, Both kept as is, the background's level on hover
    expect(screen.getByLabelText("Other").textContent).toContain("0.5 s");
    expect(screen.getByLabelText("Both").textContent).toContain("Kept as is");
    expect(screen.getByLabelText("Background").getAttribute("title")).toBe("−62 dB · almost none");
    expect(screen.getByText("about 23 s")).toBeTruthy();
    // every speaker keeps, nothing given, the background at 0 dB
    expect(screen.getByText("Nothing to change")).toBeTruthy();
    expect(runBtn().disabled).toBe(true);
    // All, Dialogue, Background
    for (const name of ["All", "Dialogue", "Background"])
      expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("the Voice pick: library voices with a clip only, searchable; Run posts the request; the result", async () => {
    const posts = serve(ready());
    const onMade = open();
    await screen.findByLabelText("Speaker 1");
    fireEvent.click(screen.getByRole("button", { name: "Voice for Speaker 1" }));
    // owner, 2026-11-30: "this list should be small and searchable": no-clip voices left out, the name and its length
    const narr = await menu().findByRole("menuitemcheckbox", { name: /Narrator/ });
    expect(narr.textContent).toBe("Narrator6.6 s");
    expect(menu().queryByRole("menuitemcheckbox", { name: /Ryan/ })).toBeNull();
    const find = menu().getByRole("searchbox", { name: "Search voices" });
    await waitFor(() => expect(document.activeElement).toBe(find));
    fireEvent.change(find, { target: { value: "zzz" } });
    expect(menu().getByText("No voices match.")).toBeTruthy();
    expect(menu().queryByRole("menuitemcheckbox", { name: /Narrator/ })).toBeNull();
    expect(menu().getByRole("menuitemcheckbox", { name: /Keep as is/ })).toBeTruthy();
    fireEvent.change(find, { target: { value: "narr" } });
    expect(menu().getByRole("menuitemcheckbox", { name: /Narrator/ })).toBeTruthy();
    fireEvent.keyDown(find, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Voice for Speaker 1" }).textContent).toContain(
      "Narrator",
    );
    // Give to › Speaker 1: the "Baa!" converts too
    fireEvent.click(screen.getByRole("button", { name: "Give to" }));
    fireEvent.click(menu().getByRole("menuitemcheckbox", { name: "Speaker 1" }));
    expect(screen.getByRole("button", { name: "Give to" }).textContent).toContain("Speaker 1");
    expect(screen.queryByText("Nothing to change")).toBeNull();
    fireEvent.click(runBtn());
    // G16 Running: the lanes read only, each with its step, Stop in the foot
    expect(await screen.findByRole("button", { name: "Stop" })).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Voice for Speaker 1" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(posts[1]).toEqual({
      path: "revoice",
      body: {
        speakers: [
          { id: "S1", target: { voice_id: "v1" } },
          { id: "S2", target: { keep: true } },
        ],
        others: [{ start: 1.8, end: 2.3, to: "S1" }],
        background_db: 0,
        separator: "htdemucs",
        consent: false,
      },
    });
    expect(
      await screen.findByText("Timing exact · voice match 0.71", {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(screen.getByText("Speaker 1 → Narrator")).toBeTruthy();
    expect(screen.getByText("Speaker 2 kept")).toBeTruthy();
    expect(onMade).toHaveBeenCalledWith(made);
    for (const name of ["Revoice again", "Show in Gallery", "Done", "Hear A", "Hear B"])
      expect(screen.getByRole("button", { name })).toBeTruthy();
  });

  it("the background alone is a change", async () => {
    serve(ready());
    open(audio(4));
    await screen.findByLabelText("Speaker 1");
    expect(runBtn().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Background level"), { target: { value: "-6" } });
    expect(screen.getByText("−6 dB")).toBeTruthy();
    expect(runBtn().disabled).toBe(false);
  });

  it("no speech found: says so and why", async () => {
    serve(ready({ state: "failed", speakers: [], error: "No speech found in this take" }));
    open();
    expect(await screen.findByText("No speech found in this take")).toBeTruthy();
    expect(screen.getByText("Revoice changes voices only.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });
});

describe("the dialog in Magic and by hand (API 1.123)", () => {
  const guessed = ready({
    speakers: [
      {
        id: "S1",
        label: "Tom",
        spans: [{ start: 0, end: 1.7 }],
        seconds: 1.7,
        guess: { asset: "a1", name: "Tom", voice_id: "v1" },
      },
      {
        id: "S2",
        label: "Pip",
        spans: [{ start: 2.3, end: 4.8 }],
        seconds: 2.5,
        guess: { asset: "a2", name: "Pip", voice_id: "v2" },
      },
    ],
    others: [],
    overlaps: [],
  });

  it("Magic: scans with board_id and block; the guesses' voices are the picks (one with no clip greyed); Characters first; Run starts the board run", async () => {
    const scans: unknown[] = [];
    answer("POST", {
      "/v1/studio/takes/{take_id}/speakers": (init) => {
        scans.push(init);
        return { status: 202, data: guessed };
      },
    });
    answer("GET", {
      "/v1/studio/takes/{take_id}/speakers": () => ({ data: guessed }),
      "/v1/studio/library": (init) =>
        (init.params as { query: { kind: string } }).query.kind === "voice"
          ? { data: { items: [voice("v1", "Narrator", true), voice("v2", "Ryan", false)] } }
          : { data: { items: [] } },
    });
    const start = vi.fn(async () => "run1");
    render(
      <RevoiceDialog
        take={src}
        at={{
          board: { board_id: "b1", block: "s1" },
          place: "The Lost Lamb · Shot 1",
          characters: ["v1", "v2"],
          start,
        }}
        onClose={vi.fn()}
        onMade={vi.fn()}
      />,
    );
    await screen.findByLabelText("Tom");
    expect(screen.getByText("The Lost Lamb · Shot 1 · 5.2 s")).toBeTruthy();
    expect(scans).toEqual([
      {
        params: { path: { take_id: src.id }, query: { board_id: "b1", block: "s1" } },
        body: {},
      },
    ]);
    // Tom on his asset's voice (a character's); Pip's has no clip: said on the row and on Run
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Voice for Tom" }).textContent).toBe("Narrator▾"),
    );
    expect(screen.getByText(/Ryan's voice has no clip/)).toBeTruthy();
    expect(screen.getByText("Pip needs a voice with a clip")).toBeTruthy();
    expect(runBtn().disabled).toBe(true);
    // the board's characters' voices first, under Characters; then the library's
    fireEvent.click(screen.getByRole("button", { name: "Voice for Pip" }));
    const text = screen.getByRole("menu").textContent!;
    expect(text.indexOf("Characters")).toBeLessThan(text.indexOf("Narrator"));
    expect(text.indexOf("Narrator")).toBeLessThan(text.indexOf("Library voices"));
    // a character's own voice with no clip keeps its row, greyed with its reason
    const ryan = menu().getByRole("menuitemcheckbox", { name: /Ryan/ });
    expect(ryan.getAttribute("aria-disabled")).toBe("true");
    expect(why(ryan)).toBe(
      "Ryan's voice has no clip: pick one of Ryan's lines, or save a take as Ryan's voice",
    );
    fireEvent.click(menu().getByRole("menuitemcheckbox", { name: /Keep as is/ }));
    expect(runBtn().disabled).toBe(false);
    fireEvent.click(runBtn());
    await waitFor(() => expect(start).toHaveBeenCalled());
    expect(start).toHaveBeenCalledWith({
      speakers: [
        { id: "S1", target: { voice_id: "v1" } },
        { id: "S2", target: { keep: true } },
      ],
      others: [],
      background_db: 0,
      separator: "htdemucs",
      consent: false,
    });
  });

  it("a span drawn on a strip and an edge moved: that speaker's spans are sent", async () => {
    const posts = serve(ready());
    open();
    await screen.findByLabelText("Speaker 1");
    const strip = screen.getByRole("group", { name: "Speaker 2's spans" });
    // 520 px for 5.2 s: 100 px a second
    strip.getBoundingClientRect = () => ({ left: 0, width: 520 }) as DOMRect;
    fireEvent.pointerDown(strip, { clientX: 50, button: 0 });
    fireEvent.pointerMove(window, { clientX: 120 });
    fireEvent.pointerUp(window, { clientX: 120 });
    expect(screen.getByLabelText("Speaker 2").textContent).toContain("3.2 s");
    // its end later by keys, 0.1 s a press
    const end = screen.getByRole("slider", { name: "Speaker 2 span 1 end" });
    fireEvent.keyDown(end, { key: "ArrowRight" });
    fireEvent.keyDown(end, { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Voice for Speaker 2" }));
    fireEvent.click(await menu().findByRole("menuitemcheckbox", { name: /Narrator/ }));
    fireEvent.click(runBtn());
    await waitFor(() => expect(posts[1]?.path).toBe("revoice"));
    expect((posts[1].body as S<"RevoiceRequest">).speakers).toEqual([
      { id: "S1", target: { keep: true } },
      {
        id: "S2",
        target: { voice_id: "v1" },
        spans: [
          { start: 0.5, end: 1.4 },
          { start: 2.3, end: 4.8 },
        ],
      },
    ]);
  });

  it("Speakers · Auto ▾ (G16): a hint scans again with max_speakers", async () => {
    const posts = serve(ready());
    open();
    await screen.findByLabelText("Speaker 1");
    fireEvent.click(screen.getByRole("button", { name: /^Speakers/ }));
    const items = screen.getAllByRole("menuitemcheckbox", { hidden: true });
    expect(items.map((b) => b.textContent!.replace("✓", ""))).toEqual([
      "Auto",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    fireEvent.click(items[3]);
    await waitFor(() =>
      expect(posts.filter((p) => p.path === "speakers").map((p) => p.body)).toEqual([
        {},
        { max_speakers: 3 },
      ]),
    );
    expect(await screen.findByLabelText("Speaker 1")).toBeTruthy();
  });
});
