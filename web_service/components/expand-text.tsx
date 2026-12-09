"use client";
// Expand (docs/mock/CreateAudio.dc.html, "The prompt, expanded"): a corner button on a multi-line text box, shown
// while its text overflows or on focus, that opens the same text in a big dialog with its count; the focus returns
// to the box on close. PromptArea uses it with `@` mentions; TextArea is a plain textarea with it.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type TextareaHTMLAttributes,
} from "react";
import { Maximize2 } from "lucide-react";
import { Modal } from "@/components/kit";

/** what the dialog's editor gets: its id, label, classes and the box's limits */
export type BigProps = {
  id: string;
  "aria-label": string;
  className: string;
  maxLength?: number;
  placeholder?: string;
};

/** The button and its dialog, inside the box's `group relative` wrapper. `editor` draws the dialog's textarea over
 * the same value (`mentions`: it takes `@` mentions, said in the hint). */
export function Expand({
  title,
  value,
  box,
  maxLength,
  placeholder,
  mentions,
  editor,
  always,
}: {
  title: string;
  value: string;
  /** the box it measures and gives the focus back to (a textarea, or the script's line list) */
  box: RefObject<HTMLElement | null>;
  maxLength?: number;
  placeholder?: string;
  mentions?: boolean;
  editor: (p: BigProps) => ReactNode;
  /** shown always, not only on overflow or focus (a box a short window may shrink: the song's style) */
  always?: boolean;
}) {
  const id = "x" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [over, setOver] = useState(false);
  const [big, setBig] = useState(false);
  useLayoutEffect(() => {
    const t = box.current;
    // ponytail: measured on each change of the text only, not when the box is resized
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a layout measure, read before paint
    if (t) setOver(t.scrollHeight > t.clientHeight);
  }, [box, value]);
  // the dialog's textarea takes the focus once the dialog is open (its own effect runs first)
  useEffect(() => {
    if (big) document.getElementById(id)?.focus();
  }, [big, id]);
  return (
    <>
      <button
        type="button"
        aria-label="Expand"
        title="Expand"
        aria-haspopup="dialog"
        // the box keeps the focus until the dialog takes it (a box that ends its editing on blur stays open)
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setBig(true)}
        className={`absolute top-0 right-0 z-[1] grid size-7 place-items-center rounded-lg bg-s3 text-t2 hover:text-t1 ${over || always ? "" : "opacity-0 group-focus-within:opacity-100 focus-visible:opacity-100"}`}
      >
        <Maximize2 size={16} aria-hidden />
      </button>
      {big && (
        <Modal
          open
          onClose={() => {
            setBig(false);
            // after the browser puts the focus back on the button
            requestAnimationFrame(() => box.current?.focus());
          }}
          title={title}
          width="w-[min(94vw,880px)]"
        >
          <div className="flex flex-col gap-3.5">
            {editor({
              id,
              "aria-label": title,
              maxLength,
              placeholder,
              className:
                "block h-[min(420px,60vh)] w-full resize-none rounded-xl border border-a1 bg-s1 px-4 py-3.5 text-[15px] leading-6 text-t1 outline-0 placeholder:text-t2",
            })}
            <div className="flex items-center gap-2 text-[12px] text-t2">
              {maxLength != null && (
                <span className="mono">
                  {value.length} / {maxLength}
                </span>
              )}
              <span>
                {maxLength != null && "· "}
                {mentions ? "@ adds an element · Esc closes" : "Esc closes"}
              </span>
              <button
                type="button"
                onClick={(e) => e.currentTarget.closest("dialog")?.close()}
                className="ml-auto h-9 rounded-field bg-a1 px-4 text-[13px] font-semibold text-[var(--on1)]"
              >
                Done
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** A plain textarea with Expand titled `expand`; the dialog's textarea calls the same onChange. */
export function TextArea({
  expand,
  wrapClassName,
  ref,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  expand: string;
  value: string;
  /** the wrapper's classes (it takes the textarea's place in the layout) */
  wrapClassName?: string;
  ref?: RefObject<HTMLTextAreaElement | null>;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = ref ?? own;
  return (
    <div className={`group relative flex flex-col ${wrapClassName ?? ""}`}>
      <textarea {...rest} ref={box} />
      {!rest.disabled && (
        <Expand
          title={expand}
          value={rest.value}
          box={box}
          maxLength={rest.maxLength}
          placeholder={rest.placeholder}
          editor={(p) => (
            <textarea
              {...p}
              spellCheck={rest.spellCheck}
              value={rest.value}
              onChange={rest.onChange}
              className={`${p.className} ${/\bmono\b/.test(rest.className ?? "") ? "mono" : ""}`}
            />
          )}
        />
      )}
    </div>
  );
}

/** A TextArea that keeps its own text and gives it to `onSave` when the box loses the focus, if it changed from
 * `saved` (a note saved on leaving it: Magic's asset Note, a block's Notes, a morph's Prompt). */
export function SavedTextArea({
  saved,
  onSave,
  ...rest
}: Omit<Parameters<typeof TextArea>[0], "value" | "onChange" | "onBlur" | "defaultValue"> & {
  saved: string;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState(saved);
  return (
    <TextArea
      {...rest}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== saved && onSave(text)}
    />
  );
}

/** Read-only long text: `lines` lines, then More / Less when it is longer (owner, 2026-12-08: "the text is big in
 * these cases show few line and a button to expand it"). Measured, so short text has no button. Give it
 * `key={text}` where the text can change under it, so a new text starts clamped. */
export function MoreText({
  text,
  lines = 4,
  className = "",
}: {
  text: string;
  lines?: number;
  className?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a layout measure, read before paint
    const measure = () => setOver(el.scrollHeight > el.clientHeight + 1);
    measure();
    // measured again when its width changes (a panel resized)
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text, open]);
  return (
    <div className="flex flex-col items-start gap-0.5">
      <p
        ref={ref}
        id={id}
        className={`m-0 break-words whitespace-pre-line ${className}`}
        style={
          open
            ? undefined
            : {
                display: "-webkit-box",
                WebkitBoxOrient: "vertical",
                WebkitLineClamp: lines,
                overflow: "hidden",
              }
        }
      >
        {text}
      </p>
      {(over || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="text-meta font-semibold text-a1 hover:underline"
        >
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
