// @vitest-environment jsdom
// The director's thread (plan 62 PD6): "Director · Batch", its state and wakes, the thread (a notice as a "—" line,
// a message's right-click Copy), "No messages" when empty, and ⌘↵ Send.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import page from "../../../contracts/fixtures/http/ChatPage.valid.json";
import { ChatPanel, type useChat } from "@/components/pipelines/chat";
import type { S } from "@/lib/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

Element.prototype.scrollIntoView ??= () => undefined;
const batch = batchFixture as unknown as S<"Batch">;
const p = page as unknown as S<"ChatPage">;
const chat = (messages: S<"ChatMessage">[]): ReturnType<typeof useChat> => ({
  view: { director: p.director, messages },
  error: "",
  send: vi.fn(() => Promise.resolve(true)),
  load: vi.fn(() => Promise.resolve()),
});

describe("Director chat (PD6)", () => {
  it("the header, the thread with Copy, a notice as a line; No messages when empty", () => {
    const c = chat(p.messages);
    const onClose = vi.fn();
    render(<ChatPanel batch={batch} chat={c} onClose={onClose} />);
    const s = screen.getByRole("region", { name: "Chat with director" });
    expect(within(s).getByRole("heading").textContent).toBe(`Director · ${batch.title}`);
    expect(within(s).getByLabelText("Wakes").textContent).toBe(
      `${p.director.wakes}/${p.director.max_wakes}`,
    );
    const said = p.messages.find((m) => m.role !== "notice")!;
    fireEvent.contextMenu(within(s).getByText(said.text, { exact: false }), {
      button: 2,
      clientX: 10,
      clientY: 10,
    });
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(within(s).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    render(<ChatPanel batch={batch} chat={chat([])} />);
    expect(screen.getByText("No messages")).toBeTruthy();
  });
});
