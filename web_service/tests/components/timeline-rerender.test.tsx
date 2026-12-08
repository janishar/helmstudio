// @vitest-environment jsdom
// plan 62 TD5: Re-render counts only the clips a workflow made; the others are listed greyed; none: Nothing to re-render.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Rerender } from "@/components/timeline/dialogs";
import type { S } from "@/lib/api";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

const clip = (id: string, take: string) => ({ id, take_id: take, offline: false });
const tl = (takes: Record<string, { workflow_id: string | null }>) =>
  ({
    id: "t1",
    revision: 1,
    target: { width: 1280, height: 720, fps: 24 },
    tracks: [{ clips: Object.keys(takes).map((t, i) => clip(`c${i}`, t)) }],
    takes: Object.fromEntries(Object.entries(takes).map(([k, v]) => [k, { ...v, title: k }])),
  }) as unknown as S<"Timeline">;

it("counts only clips a workflow made", () => {
  render(
    <Rerender
      open
      onClose={vi.fn()}
      tl={tl({ a: { workflow_id: "w" }, b: { workflow_id: null } })}
      clips={[]}
      workflows={[]}
      onDone={vi.fn()}
    />,
  );
  expect(screen.getByText("Re-render · 1 clip")).toBeTruthy();
  expect(screen.getByText("1 run")).toBeTruthy();
  expect(screen.getAllByText("no workflow")).toHaveLength(1);
});

it("imports only: Nothing to re-render", () => {
  render(
    <Rerender
      open
      onClose={vi.fn()}
      tl={tl({ a: { workflow_id: null }, b: { workflow_id: null } })}
      clips={[]}
      workflows={[]}
      onDone={vi.fn()}
    />,
  );
  expect(screen.getByText("Nothing to re-render")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Re-render" })).toBeNull();
});
