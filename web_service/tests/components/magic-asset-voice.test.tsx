// @vitest-environment jsdom
// The asset dialog's voice saved after the voices were read (owner, 2026-12-01: "play button not working in audio"; the
// Assistant's save_voice while the board was open): the list is read again for it, so its name shows and Play plays.
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { reset, seedSample } from "./magic-api";

const lib = vi.hoisted(() => ({ voiceReads: 0 }));
vi.mock("@/lib/api", async (orig) => {
  const m = await import("./magic-api");
  return {
    ...(await orig<typeof import("@/lib/api")>()),
    api: {
      ...m.api,
      GET: async (path: string, o?: { params?: { query?: { kind?: string } } }) => {
        if (path !== "/v1/studio/library") return m.api.GET(path, o as never);
        const voice = o?.params?.query?.kind === "voice";
        // the first read of the voices is from before @mara's voice was saved
        const items =
          voice && lib.voiceReads++ > 0
            ? [
                {
                  id: "warm",
                  kind: "voice",
                  name: "Gus",
                  thumb_url: "/gus.wav",
                  voice: { source: "designed", design: "Elderly man", clip: { in: 0, out: 3.6 } },
                },
              ]
            : [];
        return { data: { items }, error: undefined, response: new Response(null, { status: 200 }) };
      },
    },
  };
});
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: (await import("./magic-api")).followSession,
}));
vi.mock("@/components/magic/magic.css", () => ({}));

const { MagicBoard } = await import("@/components/magic/board");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  HTMLElement.prototype.hidePopover ??= () => undefined;
  HTMLElement.prototype.showPopover ??= () => undefined;
  document.elementsFromPoint ??= () => [];
});
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("magic-assets-folded", "0"); // the Assets row open (plan 62 S1 folds it)
  reset();
});

it("a voice missing from the first read is read again: its name shows and Play plays its clip", async () => {
  const played: string[] = [];
  vi.stubGlobal(
    "Audio",
    class {
      constructor(public src: string) {
        played.push(src);
      }
      play = () => Promise.resolve();
    },
  );
  seedSample();
  render(<MagicBoard />);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {});
  fireEvent.doubleClick(screen.getByRole("button", { name: "Asset @mara, Character" }));
  const dlg = screen.getByRole("dialog", { name: /Character · @mara/ });
  // the Voice tab (MD3): the row says its name, not its id
  fireEvent.click(within(dlg).getByRole("tab", { name: "Voice" }));
  await waitFor(() => expect(within(dlg).getByText("Gus", { selector: "b" })).toBeTruthy());
  expect(within(dlg).getByRole("button", { name: "Change voice" })).toBeTruthy();
  expect(lib.voiceReads).toBe(2);
  const play = within(dlg).getByRole("button", { name: "Play" }) as HTMLButtonElement;
  expect(play.disabled).toBe(false);
  fireEvent.click(play);
  expect(played).toEqual(["/gus.wav#t=0,3.6"]);
  vi.unstubAllGlobals();
});
