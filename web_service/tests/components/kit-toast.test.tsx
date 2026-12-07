// @vitest-environment jsdom
// Plan 62 P1 (RedesignDialogs 4.3): one Toast; 6 s, 10 s with Undo, the pointer holds it; ms null keeps it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Modal, Toast } from "@/components/kit";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Toast", () => {
  it("closes after 6 s, 10 s with Undo, and holds while hovered", () => {
    vi.useFakeTimers();
    const shut = vi.fn();
    const r = render(<Toast onClose={shut}>Exported</Toast>);
    act(() => vi.advanceTimersByTime(5_900));
    expect(shut).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(shut).toHaveBeenCalledTimes(1);
    r.unmount();

    const undo = vi.fn();
    render(
      <Toast undo onClose={undo}>
        Deleted
      </Toast>,
    );
    act(() => vi.advanceTimersByTime(4_000));
    fireEvent.mouseEnter(screen.getByRole("status"));
    act(() => vi.advanceTimersByTime(20_000));
    expect(undo).not.toHaveBeenCalled();
    fireEvent.mouseLeave(screen.getByRole("status"));
    act(() => vi.advanceTimersByTime(5_900));
    expect(undo).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(200));
    expect(undo).toHaveBeenCalledTimes(1);
  });
  it("stays while a step is under way (ms null); a bad one is an alert; × closes", () => {
    vi.useFakeTimers();
    const shut = vi.fn();
    render(
      <Toast tone="bad" ms={null} onClose={shut}>
        Runner offline
      </Toast>,
    );
    act(() => vi.advanceTimersByTime(60_000));
    expect(shut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("alert").textContent).toBe("!Runner offline");
    expect(shut).toHaveBeenCalledTimes(1);
  });
});

describe("Modal foot", () => {
  it("draws the status, a ghost Cancel that closes, and the actions", () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
    const shut = vi.fn();
    render(
      <Modal
        open
        onClose={shut}
        title="New sequence"
        foot={{ status: "16:9 · 24 fps", actions: <button className="key">Create</button> }}
      >
        body
      </Modal>,
    );
    expect(screen.getByText("16:9 · 24 fps").className).toBe("mfoot-st");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(shut).toHaveBeenCalled();
  });
});
