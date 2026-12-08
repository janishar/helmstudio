// @vitest-environment jsdom
// Media in the drawer (docs/mock/Assistant.dc.html frame 12; alpha.2 items 7, 8, 10): a take alone on an answer's
// line shows as itself with Open and Use in ›; your message shows its attachments and @-picked takes as chips; @ opens
// the picker (skills, elements, then takes and uploads) and a pick is sent as a ref, never shown as an id; a pasted image
// uploads, shows in the box, says once that a text-only model uses Look at, and is sent as the message's takes.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { why } from "./why";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/app/(auth)/actions", () => ({ signout: () => undefined }));
vi.mock("@/lib/assistant", async (orig) => ({
  ...(await orig<typeof import("@/lib/assistant")>()),
  tabClientId: () => "tabA00000001",
}));
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followEvents: () => () => undefined,
}));
const UP = "8a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";
vi.mock("@/lib/takes", async (orig) => ({
  ...(await orig<typeof import("@/lib/takes")>()),
  uploadFile: async () => ({ id: UP, title: "neon-alley.jpg" }),
}));

const { AppShell } = await import("@/components/shell");

beforeAll(() => {
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  URL.createObjectURL ??= () => "blob:x";
  URL.revokeObjectURL ??= () => undefined;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
});
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const T = "11111111-2222-4333-8444-555555555555";
const TAKE = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";
const user = { id: "u1", email: "u@x.test", name: "U", roles: ["user"] } as unknown as S<"User">;
const thread = {
  id: T,
  title: "Fox",
  state: "idle",
  client_id: null,
  pending: null,
  caps: { model_calls: 0, tool_calls: 0, memory_writes: 0 },
  created_at: "2026-11-25T00:00:00Z",
  updated_at: "2026-11-25T00:00:00Z",
};
const fox = {
  id: TAKE,
  title: "Fox at dusk · take 2",
  kind: "image",
  source: "create",
  thumb_url: "/files/f.jpg",
  url: "/files/f.jpg",
  created_at: "2026-11-25T00:00:00Z",
};
const said = (n: number, kind: "user" | "assistant", text: string, takes?: string[]) =>
  ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    turn: 1,
    kind,
    at: thread.created_at,
    text,
    ...(takes && { takes }),
  }) as S<"AssistantEntry">;

function serve(entries: S<"AssistantEntry">[]) {
  const posts: { text?: string; takes?: string[]; files?: S<"AssistantFile">[] }[] = [];
  answer("GET", {
    "/v1/studio/assistant/threads": () => ({
      data: {
        status: {
          enabled: true,
          set_up: true,
          can_set_up: false,
          first_launch: false,
          tools: [],
          thinks: false,
          sees: false,
          provider: { title: "DeepSeek", remote: true },
          web_search: null,
          limits: {
            model_calls_per_day: 200,
            tokens_per_day: 2000000,
            look_at_per_hour: 20,
            messages_per_minute: 6,
          },
        },
        threads: [thread],
      },
    }),
    "/v1/studio/assistant/threads/{thread_id}": () => ({ data: { ...thread, entries } }),
    "/v1/studio/takes/{take_id}": ({ params }) => {
      const id = (params as { path: { take_id: string } }).path.take_id;
      return id === TAKE
        ? { data: fox }
        : { data: { ...fox, id, title: "neon-alley.jpg", source: "upload" } };
    },
    "/v1/studio/takes/{take_id}/uses": () => ({
      data: {
        uses: [{ workflow_id: "ltx-i2v", param: "image", title: "First frame", action: "Video" }],
      },
    }),
    "/v1/studio/takes": ({ params }) => {
      const source = (params as { query: { source?: string } }).query.source;
      return { data: { takes: source === "upload" ? [] : [fox], next_cursor: null } };
    },
    "/v1/studio/skills": () => ({
      data: {
        skills: [{ name: "animator", title: "Animator", when: "animated shots", version: "0.1.0" }],
      },
    }),
    "/v1/studio/library": ({ params }) => {
      const kind = (params as { query: { kind: string } }).query.kind;
      return {
        data: {
          items:
            kind === "element"
              ? [{ id: "e1", kind: "element", name: "Fox", handle: "fox", thumb_url: null }]
              : [],
        },
      };
    },
  });
  answer("POST", {
    "/v1/studio/assistant/threads/{thread_id}/messages": ({ body }) => {
      posts.push(body as { text?: string; takes?: string[] });
      return {
        status: 202,
        data: { thread: { ...thread, state: "working", client_id: "tabA00000001" }, entry: null },
      };
    },
  });
  return posts;
}

async function openDrawer() {
  render(<AppShell user={user}>{null}</AppShell>);
  fireEvent.click(await screen.findByRole("button", { name: /^Assistant/ }));
  return screen.findByRole("complementary", { name: "Assistant" });
}

describe("media in answers (frame 12a)", () => {
  it("a take alone on its line shows as itself with Open and Use in ›; in a sentence it stays a chip", async () => {
    serve([
      said(2, "assistant", `Take 2, the sharpest:\n[[take:${TAKE}]]\nOr use [[take:${TAKE}]].`),
    ]);
    const d = await openDrawer();
    expect(await within(d).findByRole("img", { name: "Fox at dusk · take 2" })).toBeTruthy();
    expect(within(d).getByRole("button", { name: "take: Fox at dusk · take 2" })).toBeTruthy();
    // G3: Use in › opens the shared menu
    fireEvent.click(within(d).getByRole("button", { name: "Use in ›" }));
    expect(await screen.findByRole("menuitem", { name: "Video · First frame" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Timeline · at the playhead" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Save as element" })).toBeTruthy();
    act(closeMenu);
    fireEvent.click(within(d).getByRole("button", { name: "Open" }));
    expect(await screen.findByRole("dialog", { name: "Fox at dusk · take 2" })).toBeTruthy();
    expect(d.textContent).not.toMatch(/9a1b|\[\[/);
    // G3: Details › is the take's What went in
    expect(within(d).getByRole("button", { name: "Details ›" }).getAttribute("aria-haspopup")).toBe(
      "dialog",
    );
  });
});

// alpha.5 item 17 (docs/mock/ContextMenus.dc.html frame 9): the chat's right-click menus
describe("right-click menus (frame 9)", () => {
  const level = (lv: number) =>
    [...document.querySelectorAll<HTMLElement>(`.cm [data-lv="${lv}"]`)].map(
      (b) => b.querySelector(".lb")!.textContent,
    );
  const item = (name: string) =>
    [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find(
      (b) => b.querySelector(".lb")!.textContent === name,
    )!;
  const rightClick = (el: Element) =>
    fireEvent.contextMenu(el, { button: 2, clientX: 40, clientY: 40 });

  it("a take: Open, Use in › its list", async () => {
    serve([
      said(1, "user", `Animate [[take:${TAKE}]] slowly`),
      said(2, "assistant", `Take 2, the **sharpest**:\n[[take:${TAKE}]]`),
    ]);
    const d = await openDrawer();
    const img = await within(d).findByRole("img", { name: "Fox at dusk · take 2" });
    rightClick(img);
    expect(document.querySelector(".cm .hd")?.textContent).toBe("Fox at dusk · take 2");
    expect(level(0)).toEqual(["Open", "Use in", "Show in Gallery", "Star"]);
    fireEvent.click(item("Use in"));
    await waitFor(() =>
      expect(level(1)).toEqual([
        "Video · First frame",
        "Timeline · at the playhead",
        "Save as element",
      ]),
    );
    act(closeMenu);
    rightClick(img);
    fireEvent.click(item("Open"));
    expect(await screen.findByRole("dialog", { name: "Fox at dusk · take 2" })).toBeTruthy();
  });

  it("an answer: Copy, Retry greyed; your message: Copy", async () => {
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: write },
      configurable: true,
    });
    serve([
      said(1, "user", `Animate [[take:${TAKE}]] slowly`),
      said(2, "assistant", "Done, the **fox** is longer."),
    ]);
    const d = await openDrawer();
    rightClick(await within(d).findByText("fox"));
    expect(document.querySelector(".cm .hd")?.textContent).toBe("Assistant's answer");
    expect(level(0)).toEqual(["Copy", "Retry"]);
    expect(why(item("Retry"))).toBe("Only after a broken answer");
    fireEvent.click(item("Copy"));
    expect(write).toHaveBeenLastCalledWith("Done, the fox is longer.");
    rightClick(await within(d).findByText(/slowly/));
    expect(level(0)).toEqual(["Copy"]);
    fireEvent.click(item("Copy"));
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith("Animate Fox at dusk · take 2 slowly"),
    );
  });
});

describe("your message (frames 12d, 12e)", () => {
  it("shows its attachments above the words and @-picked takes as chips", async () => {
    serve([said(1, "user", `Animate [[take:${TAKE}]] slowly`, [UP])]);
    const d = await openDrawer();
    expect(await within(d).findByText("neon-alley.jpg")).toBeTruthy();
    expect(
      await within(d).findByRole("button", { name: "take: Fox at dusk · take 2" }),
    ).toBeTruthy();
    expect(d.textContent).not.toMatch(/9a1b|8a1b|\[\[/);
  });
});

describe("attach any file (frame 12g, API 1.146)", () => {
  it("your message shows its files: a PDF's pages, a text file's size", async () => {
    serve([
      {
        ...said(1, "user", "Does the script fit the brief?"),
        files: [
          { name: "script.fountain", chars: 12000 },
          { name: "brief.pdf", chars: 900, pages: 3 },
        ],
      },
    ]);
    const d = await openDrawer();
    expect(await within(d).findByText("script.fountain · 12 KB")).toBeTruthy();
    expect(within(d).getByText("brief.pdf · 3 pages")).toBeTruthy();
  });

  it("audio uploads as a take and a text file goes as text; no Look at line", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    expect(within(d).getByRole("button", { name: "Attach a file" })).toBeTruthy();
    const wav = new File(["x"], "rain-loop.wav", { type: "audio/wav" });
    const md = new File(["# Notes\0"], "notes.md", { type: "" });
    fireEvent.paste(box, { clipboardData: { files: [wav, md] } });
    expect(await within(d).findByText("notes.md · 1 KB")).toBeTruthy();
    expect(within(d).getByRole("button", { name: "Remove rain-loop.wav" })).toBeTruthy();
    expect(within(d).queryByText(/can't see images/)).toBeNull();
    fireEvent.change(box, { target: { value: "Cut a teaser", selectionStart: 12 } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({
      text: "Cut a teaser",
      takes: [UP],
      files: [{ name: "notes.md", text: "# Notes" }],
    });
  });

  it("files past 60k characters are red and stop the send until removed; a video attaches as a take (API 1.152)", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    const small = new File(["hello"], "a.txt", { type: "text/plain" });
    const big = new File(["x".repeat(60000)], "notes.txt", { type: "text/plain" });
    const clip = new File(["x"], "clip.mp4", { type: "video/mp4" });
    fireEvent.paste(box, { clipboardData: { files: [small, big, clip] } });
    expect(await within(d).findByText("Files over 60k characters")).toBeTruthy();
    expect(within(d).getByRole("button", { name: "Remove clip.mp4" })).toBeTruthy();
    expect(within(d).getByText("notes.txt · 60 KB").closest(".att-chip")!.className).toMatch(/bad/);
    fireEvent.change(box, { target: { value: "Read", selectionStart: 4 } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(posts).toHaveLength(0);
    fireEvent.click(within(d).getByRole("button", { name: "Remove notes.txt" }));
    expect(within(d).queryByText("Files over 60k characters")).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].files).toEqual([{ name: "a.txt", text: "hello" }]);
    expect(posts[0].takes).toEqual([UP]);
  });
});

describe("the box (frames 12c, 12e, 12f)", () => {
  it("@ lists elements then takes; Enter picks; the pick is sent as a ref", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    fireEvent.change(box, { target: { value: "Animate @fo", selectionStart: 11 } });
    const list = await within(d).findByRole("listbox", { name: "Pick a skill, take or element" });
    expect(await within(list).findByRole("option", { name: /@fox/ })).toBeTruthy();
    expect(await within(list).findByRole("option", { name: /Fox at dusk/ })).toBeTruthy();
    expect(box.getAttribute("aria-controls")).toBe(list.id);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    await waitFor(() => expect(box.getAttribute("aria-activedescendant")).toBe("at-1"));
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect((box as HTMLTextAreaElement).value).toBe("Animate [Fox at dusk · take 2] "),
    );
    fireEvent.change(box, {
      target: { value: "Animate [Fox at dusk · take 2] slowly", selectionStart: 37 },
    });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].text).toBe(`Animate [[take:${TAKE}]] slowly`);
  });

  it("@ lists Skills first, then takes; picking a skill inserts @<skill>, picking a take its title", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    fireEvent.change(box, { target: { value: "@an", selectionStart: 3 } });
    const list = await within(d).findByRole("listbox", { name: "Pick a skill, take or element" });
    await within(list).findByRole("option", { name: /Fox at dusk/ });
    expect(await within(list).findByRole("option", { name: /@animator/ })).toBeTruthy();
    const heads = [...list.querySelectorAll("h4")].map((h) => h.textContent);
    expect(heads).toEqual(["Skills", "Takes · newest first"]);
    const opts = within(list).getAllByRole("option");
    expect(opts[0].textContent).toBe("@animatorskill");
    expect(opts[1].textContent).toMatch(/Fox at dusk/);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("@animator "));
    fireEvent.change(box, { target: { value: "@animator @an", selectionStart: 13 } });
    await within(d).findByRole("option", { name: /Fox at dusk/ });
    fireEvent.click(within(d).getByRole("option", { name: /Fox at dusk/ }));
    await waitFor(() =>
      expect((box as HTMLTextAreaElement).value).toBe("@animator [Fox at dusk · take 2] "),
    );
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].text).toBe(`@animator [[take:${TAKE}]]`); // sent trimmed
  });

  it("a message within 4000 characters that its picks' refs push past them is not sent", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    fireEvent.change(box, { target: { value: "@fo", selectionStart: 3 } });
    await within(d).findByRole("option", { name: /Fox at dusk/ });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toMatch(/^\[Fox at dusk/));
    const long = (box as HTMLTextAreaElement).value + "x".repeat(3970); // 3993 in the box, 4017 sent
    fireEvent.change(box, { target: { value: long, selectionStart: long.length } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await within(d).findByText(/Too long with its picked takes/)).toBeTruthy();
    expect(posts).toHaveLength(0);
  });

  it("a pasted image uploads, shows in the box, says the model uses Look at, and goes as takes", async () => {
    const posts = serve([]);
    const d = await openDrawer();
    const box = within(d).getByRole("textbox", { name: "Message the assistant" });
    const file = new File(["x"], "image.png", { type: "image/png" });
    fireEvent.paste(box, { clipboardData: { files: [file] } });
    expect(await within(d).findByText("Pasted image")).toBeTruthy();
    expect(within(d).getByText("This model can't see images; it will use Look at.")).toBeTruthy();
    fireEvent.change(box, { target: { value: "Same, but wetter", selectionStart: 16 } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ text: "Same, but wetter", takes: [UP] });
    expect(within(d).queryByText("Pasted image")).toBeNull();
  });
});
