"use client";
// A small in-app name dialog in place of window.prompt(), which Electron (the Mac app) does not support. Styled like the
// Timeline's rename (a Modal, one field, Save): `askName("Board name", b.name, { max: 40 })` resolves to the new trimmed
// name, or null when cancelled, empty or unchanged. Enter saves, Escape cancels, the text is selected on open.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Modal } from "@/components/kit";

function NameDialog({
  title,
  value,
  max,
  done,
}: {
  title: string;
  value: string;
  max: number;
  done: (name: string | null) => void;
}) {
  const [name, setName] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.select();
  }, []);
  const next = name.trim();
  const ok = next !== "" && next !== value;
  return (
    <Modal open onClose={() => done(null)} title={title} width="w-[min(92vw,380px)]">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          done(ok ? next : null);
        }}
      >
        <label htmlFor="name-dialog" className="sr-only">
          {title}
        </label>
        <input
          id="name-dialog"
          ref={input}
          className="in h-[38px]"
          value={name}
          maxLength={max}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="chip bevel rounded-[10px]" disabled={!ok}>
          Save
        </button>
      </form>
    </Modal>
  );
}

let given: string | null = null;
/** The Assistant's press of a rename item with its `value` (plan 46): the next askName answers it at once, no dialog. */
export function giveName(v: string | null) {
  given = v;
}

/** Asks for a name; resolves to the trimmed new name, or null (cancelled, empty or unchanged). */
export function askName(title: string, value: string, { max = 120 } = {}): Promise<string | null> {
  if (given !== null) {
    const v = given.trim().slice(0, max);
    given = null;
    return Promise.resolve(v && v !== value ? v : null);
  }
  return new Promise((resolve) => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const done = (name: string | null) => {
      resolve(name);
      // after this event: unmounting inside the dialog's own close event would tear it down mid-handler
      setTimeout(() => {
        root.unmount();
        el.remove();
      });
    };
    root.render(<NameDialog title={title} value={value} max={max} done={done} />);
  });
}
