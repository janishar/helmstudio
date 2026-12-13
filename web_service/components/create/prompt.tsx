"use client";
// A prompt textarea with `@` mentions (docs/mock/Elements.dc.html): a real textarea over a highlight layer that
// draws each mention as a chip (an unknown handle marked), and the `@` menu at the caret (GET
// /v1/studio/library?kind=element&q=…&limit=8). The value stays plain text with `@handle`.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type TextareaHTMLAttributes,
} from "react";
import {
  ArrowLeftRight,
  AtSign,
  MapPin,
  Package,
  Pencil,
  Plus,
  Trash2,
  Type,
  UserRound,
} from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ElementEditor } from "@/components/create/elements";
import { Expand } from "@/components/expand-text";
import { Seg } from "@/components/gallery/revoice";
import { api, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { groupLabel, reloadLibrary, useLibrary } from "@/lib/library";
import { insertMention, mentionAt, mentionRanges, mentioned, scan } from "@/lib/mentions";

type Item = S<"LibraryItem">;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & {
  value: string;
  onChange: (v: string) => void;
  /** the wrapper's classes (it takes the textarea's place in the layout) */
  wrapClassName?: string;
  /** an Expand button that opens the same text in a dialog titled this (docs/mock/CreateAudio.dc.html, "The prompt,
   * expanded"): shown while the text overflows, or on focus */
  expand?: string;
};

/** The handles the library knows, or null while it is not known (nothing is marked then). */
function useKnown() {
  const lib = useLibrary();
  return lib && new Set(lib.map((e) => e.handle));
}

export function PromptArea({
  value,
  onChange,
  className,
  wrapClassName,
  onKeyDown,
  onBlur,
  expand,
  ...rest
}: Props) {
  const known = useKnown();
  const lib = useLibrary();
  // an @ chip's Edit @x or New element @x (ContextMenus frame 7)
  const [editing, setEditing] = useState<{ item?: Item; handle?: string } | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const uid = "m" + useId().replace(/[^a-zA-Z0-9]/g, "");
  // the caret while focused (null: not focused), and the token whose menu Escape closed
  const [caret, setCaret] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const at = caret == null ? null : mentionAt(value, caret);
  const q = at && at.start !== dismissed ? at.query : null;
  const [found, setFound] = useState<{ q: string; items: Item[] } | null>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (q == null) return;
    let stop = false;
    const t = setTimeout(
      () =>
        ok(api.GET("/v1/studio/library", { params: { query: { kind: "element", q, limit: 8 } } }))
          .then((l) => {
            if (stop) return;
            setFound({ q, items: l.items });
            setActive(0);
          })
          .catch(() => undefined),
      found ? 80 : 0,
    );
    return () => {
      stop = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the query starts a search
  }, [q]);
  const items = q != null && found ? found.items : [];
  const open = q != null && !!found;

  useLayoutEffect(() => {
    const m = menu.current;
    if (!m) return;
    if (open && !m.matches(":popover-open")) m.showPopover();
    if (!open && m.matches(":popover-open")) m.hidePopover();
  }, [open]);

  function pick(it: Item) {
    if (!at || !it.handle) return;
    // the menu searched the server: a handle this tab's list does not have yet is read again, not marked unknown
    if (known && !known.has(it.handle)) void reloadLibrary();
    setCaret(typeMention(ta.current, value, at.start, at.end, it.handle, onChange));
  }

  /** Puts `text` over [start, end) as typing would (⌘Z takes it back). */
  function typeOver(start: number, end: number, text: string) {
    const el = ta.current;
    el?.focus();
    el?.setSelectionRange(start, end);
    const done = (() => {
      try {
        return (
          !!el &&
          el.value === value &&
          document.execCommand(text ? "insertText" : "delete", false, text)
        );
      } catch {
        return false;
      }
    })();
    if (!done) onChange(value.slice(0, start) + text + value.slice(end));
  }
  /** A right-click on an @ chip (drawn under the textarea): the chip's menu; elsewhere the text field's. */
  function chipMenu(e: React.MouseEvent) {
    const hit = [...(back.current?.querySelectorAll<HTMLElement>("[data-start]") ?? [])].find(
      (el) =>
        [...el.getClientRects()].some(
          (r) =>
            e.clientX >= r.left &&
            e.clientX <= r.right &&
            e.clientY >= r.top &&
            e.clientY <= r.bottom,
        ),
    );
    const r = hit && ranges.find((x) => x.start === Number(hit.dataset.start));
    if (!r) return;
    const item = lib?.find((x) => x.handle === r.handle);
    const others = (lib ?? []).filter((x) => x.handle && x.handle !== r.handle);
    openMenu(e, {
      title: item ? `@${r.handle} · ${item.name}` : `@${r.handle} · no element`,
      items: [
        item
          ? { label: `Edit @${r.handle}`, icon: Pencil, onPick: () => setEditing({ item }) }
          : {
              label: `New element @${r.handle}`,
              icon: Plus,
              onPick: () => setEditing({ handle: r.handle }),
            },
        {
          label: "Replace with",
          icon: ArrowLeftRight,
          off: others.length ? undefined : "No other elements yet",
          items: others.map((x) => ({
            label: `@${x.handle}`,
            icon: AtSign,
            onPick: () =>
              setCaret(typeMention(ta.current, value, r.start, r.end, x.handle!, onChange)),
          })),
        },
        { label: "Write as text", icon: Type, onPick: () => typeOver(r.start, r.start, "@") },
        "-",
        {
          label: "Remove from prompt",
          icon: Trash2,
          danger: true,
          onPick: () => typeOver(r.start, r.end, ""),
        },
      ],
    });
  }

  // the highlight layer: the text cut at each mention and at the open token's @ (the menu's anchor)
  const ranges = mentionRanges(value);
  const cuts = [
    ...new Set([
      0,
      value.length,
      ...ranges.flatMap((r) => [r.start, r.end]),
      ...(open && at ? [at.start] : []),
    ]),
  ].sort((a, b) => a - b);
  const opt = (i: number) => `${uid}-${i}`;
  return (
    // data-mentions: the text field's menu has Insert @… (components/context-menu.tsx)
    <div className={`group relative ${wrapClassName ?? ""}`} data-mentions>
      <div
        ref={back}
        aria-hidden
        className={className}
        style={{
          position: "absolute",
          inset: 0,
          height: "auto",
          overflow: "hidden",
          whiteSpace: "pre-wrap",
          overflowWrap: "break-word",
          color: "transparent",
          pointerEvents: "none",
          // the same gutter on both layers, so they wrap alike when the textarea scrolls
          scrollbarGutter: "stable",
        }}
      >
        {cuts.slice(0, -1).map((a, i) => {
          const b = cuts[i + 1];
          const r = ranges.find((x) => x.start <= a && b <= x.end);
          // the token being typed is not marked yet
          const bad = r && known && !known.has(r.handle) && r.start !== at?.start;
          return (
            <span
              key={a}
              data-start={r?.start}
              className={r ? (bad ? "mention-chip mention-unknown" : "mention-chip") : undefined}
              style={
                open && at?.start === a
                  ? ({ anchorName: `--${uid}` } as React.CSSProperties)
                  : undefined
              }
            >
              {value.slice(a, b)}
            </span>
          );
        })}
        {/* a textarea draws a line after a final newline, a div does not: keep the layers the same height */}
        {value.endsWith("\n") && "\u200b"}
      </div>
      <textarea
        {...rest}
        ref={ta}
        role="combobox"
        aria-expanded={open}
        aria-controls={uid}
        aria-autocomplete="list"
        aria-activedescendant={open && items.length ? opt(active) : undefined}
        className={className}
        style={{
          ...rest.style,
          position: "relative",
          // block: an inline textarea leaves a gap under it, which made the colour layer 5px taller and drift
          display: "block",
          background: "transparent",
          scrollbarGutter: "stable",
        }}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart);
          // Escape closed the menu of one token only: once it is gone or another one, a new @ opens it again
          if (mentionAt(e.target.value, e.target.selectionStart)?.start !== dismissed)
            setDismissed(null);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onContextMenu={chipMenu}
        onFocus={(e) => setCaret(e.currentTarget.selectionStart)}
        onBlur={(e) => {
          setCaret(null);
          setDismissed(null);
          onBlur?.(e);
        }}
        onScroll={(e) => {
          if (back.current) back.current.scrollTop = e.currentTarget.scrollTop;
        }}
        onKeyDown={(e) => {
          // an IME's Enter commits what is being composed: never the menu's
          if (e.nativeEvent.isComposing || e.keyCode === 229) return onKeyDown?.(e);
          if (open && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setDismissed(at?.start ?? null);
            return;
          }
          if (open && items.length && !e.metaKey && !e.ctrlKey && !e.altKey) {
            const n = items.length;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              return;
            }
            if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
              e.preventDefault();
              pick(items[Math.min(active, n - 1)]);
              return;
            }
          }
          onKeyDown?.(e);
        }}
      />
      <div
        ref={menu}
        id={uid}
        popover="manual"
        role="listbox"
        aria-label="Elements"
        className="pop w-[300px] flex-col [&:popover-open]:flex gap-0.5 border border-s5 p-2"
        style={
          {
            positionAnchor: `--${uid}`,
            positionArea: "top span-right",
            positionTryFallbacks: "flip-block",
            marginBlock: 6,
          } as React.CSSProperties
        }
      >
        {items.map((it, i) => (
          <div
            key={it.id}
            id={opt(i)}
            role="option"
            aria-selected={i === active}
            tabIndex={-1}
            className={`flex cursor-pointer items-center gap-2.5 rounded-field px-2 py-1.5 ${i === active ? "bg-s4" : ""}`}
            // keep the focus (and the caret) in the textarea
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(it)}
          >
            {it.thumb_url ? (
              <img
                loading="lazy"
                decoding="async"
                src={safeUrl(it.thumb_url)}
                alt=""
                className="size-8 shrink-0 rounded-md object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-md border border-dashed border-dash bg-s1 text-t2"
              >
                {it.group === "location" ? (
                  <MapPin size={14} />
                ) : it.group === "prop" ? (
                  <Package size={14} />
                ) : (
                  <UserRound size={14} />
                )}
              </span>
            )}
            <span className="flex min-w-0 flex-col">
              <b className="mono truncate text-[13px] font-medium">@{it.handle}</b>
              <small className="truncate text-[12px] text-t2">
                {it.name} · {groupLabel(it.group)}
              </small>
            </span>
          </div>
        ))}
        {!items.length && (
          <span className="px-2 py-1.5 text-[13px] text-t2">{q ? "No match" : "No elements"}</span>
        )}
        <span className="px-2 pt-1.5 pb-0.5 text-[11px] text-t2">
          ↑↓ choose · Enter or Tab inserts · Esc closes · @@ types a literal @
        </span>
      </div>
      {editing && (
        <ElementEditor
          open
          onClose={() => setEditing(null)}
          item={editing.item}
          handle={editing.handle}
          onSaved={() => void reloadLibrary()}
        />
      )}
      {expand && (
        <Expand
          title={expand}
          value={value}
          box={ta}
          maxLength={rest.maxLength}
          placeholder={rest.placeholder}
          mentions
          editor={(p) => (
            <PromptArea
              {...p}
              // a mono box (the dialogue script) stays mono in the dialog
              className={`${p.className} ${/\bmono\b/.test(className ?? "") ? "mono" : ""}`}
              value={value}
              onChange={onChange}
            />
          )}
        />
      )}
    </div>
  );
}

/** The composer's mention chips (the mock's `@fox` `@snowfield`): each distinct handle once, an unknown one marked. */
export function MentionChips({ texts }: { texts: string[] }) {
  const known = useKnown();
  return [...new Set(texts.flatMap(mentioned))].map((h) => {
    const bad = known && !known.has(h);
    return (
      <span
        key={h}
        title={
          bad ? `No element @${h}: make it in Elements, or write @@${h} for the text` : undefined
        }
        className={`mono self-center justify-self-start rounded-lg bg-s5 px-2.5 py-1 text-[12px] ${bad ? "text-bad underline decoration-wavy" : ""}`}
      >
        @{h}
      </span>
    );
  });
}

/** Text with its mentions drawn as chips (a batch table's prompt cells). */
export function MentionText({ text }: { text: string }) {
  const known = useKnown();
  return scan(text).map((p, i) => {
    const raw = "text" in p ? p.text : p.raw;
    if ("text" in p) return <span key={i}>{raw}</span>;
    const bad = known && !known.has(p.mention);
    return (
      <span
        key={i}
        className={`mono text-[12px] ${bad ? "mention-chip mention-unknown" : "mention-chip"}`}
      >
        {raw}
      </span>
    );
  });
}

/** Puts `@handle` over [start, end) of the textarea as typing would, so the browser's undo takes it back (its input
 * event reaches `set` through onChange); without the textarea or the command, through `set`. Answers the caret. */
function typeMention(
  el: HTMLTextAreaElement | null,
  value: string,
  start: number,
  end: number,
  handle: string,
  set: (v: string) => void,
) {
  const r = insertMention(value, start, end, handle);
  el?.focus();
  el?.setSelectionRange(start, end);
  // ponytail: execCommand is deprecated, yet the one way to keep the native undo stack of a textarea
  if (
    !el ||
    el.value !== value ||
    !document.execCommand("insertText", false, r.text.slice(start, r.caret))
  ) {
    set(r.text);
    requestAnimationFrame(() => el?.setSelectionRange(r.caret, r.caret));
  }
  return r.caret;
}

/** Puts `@handle` into the textarea `id` at its caret (or over its selection), and focuses it. */
export function insertAtCaret(id: string, value: string, handle: string, set: (v: string) => void) {
  const el = document.getElementById(id) as HTMLTextAreaElement | null;
  const s = el?.selectionStart ?? value.length;
  typeMention(el, value, s, el?.selectionEnd ?? s, handle, set);
}

/** The parts of a song's style ("lo-fi, piano, rain"): the words between commas, trimmed, none empty. */
export const styleTags = (v: string) =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/** A song's style as tags (RedesignCreateDeep CD3: "lo-fi × piano × rain|"): each word or phrase a chip with ×, the
 * one being typed in the line after them; a comma or Enter ends a tag, Backspace on an empty line takes the last one
 * back. The value stays the plain text the model reads, the tags joined by ", ". ⌘/Ctrl+Enter submits. */
export function StyleTags({
  id,
  value,
  onChange,
  maxLength,
  invalid,
  describedBy,
  onLong,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  invalid?: boolean;
  describedBy?: string;
  /** a paste with a line break or over 300 characters: the whole value, to show as Text (CD3b) */
  onLong?: (v: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const parts = styleTags(value);
  // the line being typed is the value's last part (a value set elsewhere is all tags)
  const tags =
    draft.trim() && parts[parts.length - 1] === draft.trim() ? parts.slice(0, -1) : parts;
  const put = (ts: string[], d: string) => {
    onChange([...ts, d.trim()].filter(Boolean).join(", ").slice(0, maxLength));
    setDraft(d);
  };
  return (
    <div
      className="flex min-h-11 flex-wrap items-center gap-1.5"
      onClick={(e) => e.target === e.currentTarget && document.getElementById(id)?.focus()}
    >
      {tags.map((t, i) => (
        <span
          key={`${t}-${i}`}
          className="inline-flex h-7 items-center gap-1 rounded-lg bg-s5 pr-1 pl-2.5 text-[13px]"
        >
          {t}
          <button
            type="button"
            aria-label={`Remove ${t}`}
            onClick={() =>
              put(
                tags.filter((_, j) => j !== i),
                draft,
              )
            }
            className="grid size-5 place-items-center rounded-md text-t2 hover:text-t1"
          >
            ×
          </button>
        </span>
      ))}
      <input
        id={id}
        value={draft}
        placeholder={tags.length ? "" : "Style"}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => {
          const v = e.target.value;
          // a comma ends the tag (a pasted list makes several)
          if (v.includes(",")) {
            const more = v.split(",");
            put(
              [
                ...tags,
                ...more
                  .slice(0, -1)
                  .map((x) => x.trim())
                  .filter(Boolean),
              ],
              more.pop()!,
            );
          } else put(tags, v);
        }}
        onPaste={(e) => {
          const t = e.clipboardData.getData("text");
          if (!onLong || !styleAsText(t)) return;
          e.preventDefault();
          // the paste in the line being typed, kept as pasted (the input would drop its line breaks)
          const el = e.currentTarget;
          const line =
            draft.slice(0, el.selectionStart ?? draft.length) +
            t +
            draft.slice(el.selectionEnd ?? draft.length);
          onLong(
            [...tags, line]
              .filter((x) => x.trim())
              .join(", ")
              .slice(0, maxLength),
          );
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.currentTarget.form?.requestSubmit();
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (draft.trim()) setDraft("");
          } else if (e.key === "Backspace" && !draft && tags.length) {
            e.preventDefault();
            put(tags.slice(0, -1), tags[tags.length - 1]);
          }
        }}
        className="h-8 min-w-24 flex-1 border-0 bg-transparent text-[15px] text-t1 outline-0 placeholder:text-t2"
      />
    </div>
  );
}

/** Whether a song's style opens as Text (CD3b): it has a line break or is over 300 characters. */
export const styleAsText = (v: string) => v.includes("\n") || v.length > 300;

/** Text to Tags: split at the commas, trimmed, empties dropped (Tags to Text keeps the value: already joined). */
export const textToTags = (v: string) => styleTags(v).join(", ");

/** The Tags | Text mode a song's style shows: chosen again when `value` is set from outside to a different value
 * (Retry, Use these settings, the Assistant, a preset, Undo); a pick by hand or the user's own typing (`own`) holds
 * until then. The same value set again keeps the pick (nothing the model gets changes). */
export function useStyleMode(value: string) {
  const [s, setS] = useState(() => ({ v: value, text: styleAsText(value) }));
  // set from outside: choose again (state adjusted while rendering, React's pattern for props that change)
  if (s.v !== value) setS({ v: value, text: styleAsText(value) });
  const text = s.v !== value ? styleAsText(value) : s.text;
  return {
    text,
    own: (v: string, asText = text) => setS({ v, text: asText }),
  };
}

/** Sizes `box` to its text, 2 lines to 8 (21px each), then it scrolls inside; again when its width changes. Put it
 * after the textarea (its ref is attached in tree order during the layout phase) and ahead of Expand, so Expand
 * measures the final height. */
function Grow({ box, value }: { box: React.RefObject<HTMLTextAreaElement | null>; value: string }) {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let w = -1;
    const fit = () => {
      if (el.clientWidth === w) return; // a height change of its own is no reason to measure again
      w = el.clientWidth;
      el.style.setProperty("height", "auto");
      el.style.setProperty("height", `${Math.min(168, Math.max(42, el.scrollHeight))}px`);
    };
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [box, value]);
  return null;
}

/** A song's style as Tags or Text (RedesignCreateDeep CD3b, CD3c): the "Tags | Text" toggle at the field's right
 * edge; Text is a textarea in the lyrics' type that grows to its text, up to 8 lines, into the space the composer has
 * left (it shrinks to 2 lines first, before the lyrics: form.tsx), then scrolls, with Expand ("Style") always shown;
 * the value sent exactly as typed. Tags is off while the text has a line break. The count shows from 90% of the max. */
export function StyleField({
  id,
  value,
  onChange,
  maxLength,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  invalid?: boolean;
  describedBy?: string;
}) {
  const mode = useStyleMode(value);
  const ta = useRef<HTMLTextAreaElement>(null);
  const put = (v: string, asText?: boolean) => {
    mode.own(v, asText);
    onChange(v);
  };
  const toggle = (
    <Seg
      label="Style as"
      className="sts shrink-0"
      value={mode.text ? "text" : "tags"}
      options={[
        ["tags", "Tags"],
        ["text", "Text"],
      ]}
      off={value.includes("\n") ? { tags: "Line breaks" } : undefined}
      onChange={(m) => (m === "text" ? put(value, true) : put(textToTags(value), false))}
    />
  );
  const field = mode.text ? (
    // the composer's one shrinking item here (its wrappers are `contents`): it gives way first (shrink-99), down to
    // 2 lines, 91 px: padding 3 + 8, the bar 34 (the toggle: 28 + padding 2 × 2 + border), gap 4, 2 lines 42
    <div className="group relative flex min-h-[91px] shrink-[99] flex-col gap-1 rounded-xl bg-s1 pt-[3px] pr-[3px] pb-2 pl-2.5">
      <textarea
        ref={ta}
        id={id}
        value={value}
        rows={2}
        placeholder="Style"
        maxLength={maxLength}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(e) => put(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
        }}
        // Grow's height is its flex basis: a short composer shrinks it to 2 lines (42 px); it scrolls inside
        className="block min-h-[42px] w-full resize-none overflow-y-auto border-0 bg-transparent p-0 pr-3.5 text-[15px] leading-[21px] text-t1b outline-0 placeholder:text-t2"
      />
      {/* after the textarea: its ref is set by now, so Grow and Expand measure it (the bar shows first by order) */}
      <Grow box={ta} value={value} />
      <div className="order-first flex shrink-0 items-center">
        <span className="grow" />
        <span className="relative mr-1.5 size-7">
          <Expand
            title="Style"
            value={value}
            box={ta}
            always
            maxLength={maxLength}
            placeholder="Style"
            editor={(p) => <textarea {...p} value={value} onChange={(e) => put(e.target.value)} />}
          />
        </span>
        {toggle}
      </div>
    </div>
  ) : (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <StyleTags
          id={id}
          value={value}
          onChange={put}
          onLong={(v) => {
            put(v, true);
            // the Tags line had the focus: the Text box takes it, the caret at the end
            requestAnimationFrame(() => {
              const el = ta.current;
              el?.focus();
              el?.setSelectionRange(v.length, v.length);
            });
          }}
          maxLength={maxLength}
          invalid={invalid}
          describedBy={describedBy}
        />
      </div>
      {toggle}
    </div>
  );
  return (
    // contents: the field is the composer's own flex item, so its min-height holds (a nested column would not pass it up)
    <div className="contents">
      {field}
      {maxLength != null && value.length >= maxLength * 0.9 && (
        // the composer's 12 px gap less 4: the 8 px it had (the wrapper is contents)
        <span className="mono -mt-1 text-[11px] text-t2">
          {value.length} / {maxLength}
        </span>
      )}
    </div>
  );
}

/** `[tag]` put into `value` at [start, end), on a line of its own: the text and where the caret goes after it. */
export function withTag(value: string, start: number, end: number, tag: string) {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = before === "" || before.endsWith("\n") ? "" : "\n";
  const text = `${lead}[${tag}]\n`;
  return { text: before + text + after.replace(/^\n/, ""), caret: start + text.length };
}

/** The Lyrics box under a song's style (docs/mock/CreateMusicSound.dc.html frame 1, LyricsBox in the Design System):
 * the heading, one chip per section tag the model knows (`tags`, each put in at the caret as `[tag]`), Instrumental
 * at the end of the bar (on: the text goes, as its `when` says), and the text with its tag lines in the accent. */
export function LyricsBox({
  id,
  label,
  tags,
  value,
  onChange,
  instrumental,
  hidden,
  error,
  max,
  also = 0,
}: {
  id: string;
  label: string;
  tags: string[];
  /** the param's cap: the box stops there and counts under the text ("3,812 / 4,000", `warn` in the last 100) */
  max?: number;
  /** characters counted with the lyrics against `max` (ACE Music: the description, AceMusic AM1, AM1d) */
  also?: number;
  value: string;
  onChange: (v: string) => void;
  /** the Instrumental switch, when the model has one (`why`: a rule refuses it now: greyed, the reason on hover) */
  instrumental?: { on: boolean; set: (on: boolean) => void; why?: string };
  /** Instrumental is on: the text is not sent, so not shown */
  hidden?: boolean;
  error?: string;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const put = (tag: string) => {
    const el = ta.current;
    const s = el?.selectionStart ?? value.length;
    const e = el?.selectionEnd ?? s;
    const r = withTag(value, s, e, tag);
    // typed into the textarea itself (the native undo keeps it, and the caret is right at once, so keys pressed
    // straight after land after the tag); the state follows from its input event
    el?.focus();
    el?.setSelectionRange(s, Math.min(value.length, e + (value.slice(e).startsWith("\n") ? 1 : 0)));
    const inserted = r.text.slice(s, r.caret);
    let done = false;
    try {
      done = !!el && el.value === value && document.execCommand("insertText", false, inserted);
    } catch {
      done = false;
    }
    if (!done) {
      onChange(r.text);
      requestAnimationFrame(() => el?.setSelectionRange(r.caret, r.caret));
    }
  };
  const text = "text-[14px] leading-[21px] whitespace-pre-wrap break-words";
  return (
    // the lyrics take twice the style's share of the composer's free height (grow-2), 6 lines; in a short window
    // they give way to the stage down to 2 lines (92 px: tags 26 + gap 6 + 42 + padding and border; it scrolls
    // in itself if its tags wrap), then the composer scrolls (alpha.12 row 43); not while Instrumental hides them
    <div
      className={`flex flex-col gap-1.5 rounded-field border border-s4 bg-s1 px-2.5 py-2 ${hidden ? "" : "min-h-[92px] grow-[2] overflow-y-auto"}`}
    >
      <div
        role="group"
        aria-label={`${label} tags`}
        className="flex flex-wrap items-center gap-1.5"
      >
        <b className="mr-1 text-[13px]">{label}</b>
        {tags.map((t) => (
          <button
            key={t}
            type="button"
            title={`Put [${t}] at the cursor`}
            aria-label={`[${t}]`}
            disabled={hidden}
            onClick={() => put(t)}
            className="h-[26px] rounded-[7px] bg-s4 px-2 text-[12px] text-t1 disabled:opacity-45"
          >
            + {t}
          </button>
        ))}
        {instrumental && (
          <label className="ml-auto flex items-center gap-2 text-[13px] text-t2">
            Instrumental
            <button
              type="button"
              role="switch"
              aria-checked={instrumental.on}
              aria-label="Instrumental"
              aria-disabled={instrumental.why ? true : undefined}
              title={instrumental.why}
              onClick={() => !instrumental.why && instrumental.set(!instrumental.on)}
              className={`flex h-[22px] w-9 shrink-0 rounded-full border border-line p-0.5 ${instrumental.why ? "cursor-not-allowed opacity-45" : ""}`}
              style={{ background: instrumental.on ? "var(--a2)" : "var(--s1)" }}
            >
              <span
                className="block size-4 rounded-full transition-transform"
                style={{
                  background: instrumental.on ? "var(--on2)" : "var(--t2)",
                  transform: instrumental.on ? "translateX(14px)" : undefined,
                }}
              />
            </button>
          </label>
        )}
      </div>
      {!hidden && (
        <div className="group relative flex min-h-[42px] grow flex-col">
          {/* the tag lines in the accent: a layer under a see-through textarea, same font and gutter so the lines
              wrap alike; it follows the textarea's scroll (up to 10 lines, then it scrolls; Expand opens it big) */}
          <div
            ref={layer}
            aria-hidden
            className={`${text} pointer-events-none absolute inset-0 overflow-hidden pr-9 text-t1`}
            style={{ scrollbarGutter: "stable" }}
          >
            {value.split("\n").map((l, i) => (
              <div key={i} className={/^\s*\[[^\]]+\]\s*$/.test(l) ? "text-a2" : undefined}>
                {l || " "}
              </div>
            ))}
          </div>
          <textarea
            ref={ta}
            id={id}
            aria-label={label}
            // 6 lines, then the composer's free height; 2 the least in a short window: more scrolls (the layer
            // follows), Expand opens it big
            rows={6}
            value={value}
            maxLength={max}
            placeholder="[verse] the words, a line each"
            aria-invalid={!!error || undefined}
            style={
              {
                height: 126,
                scrollbarGutter: "stable",
              } as React.CSSProperties
            }
            onChange={(e) => onChange(e.target.value)}
            onScroll={(e) => {
              if (layer.current) layer.current.scrollTop = e.currentTarget.scrollTop;
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
                e.currentTarget.form?.requestSubmit();
            }}
            className={`${text} relative block min-h-[42px] w-full shrink grow resize-none overflow-y-auto border-0 bg-transparent p-0 pr-9 text-transparent caret-t1 outline-0 placeholder:text-t2`}
          />
          <Expand
            title={label}
            value={value}
            box={ta}
            maxLength={max}
            placeholder="[verse] the words, a line each"
            editor={(p) => (
              <textarea {...p} value={value} onChange={(e) => onChange(e.target.value)} />
            )}
          />
        </div>
      )}
      {!hidden && max != null && (
        <span
          aria-live="polite"
          title={also ? "Description + lyrics" : undefined}
          className={`mono self-end text-[12px] ${value.length + also > max ? "font-semibold text-bad" : value.length + also >= max - 100 ? "font-semibold text-warn" : "text-t2"}`}
        >
          {(value.length + also).toLocaleString("en-US")} / {max.toLocaleString("en-US")}
        </span>
      )}
      {hidden && instrumental?.on && (
        <span aria-hidden className="py-1 text-[14px] text-t2">
          Instrumental
        </span>
      )}
      {error && <span className="text-[12px] text-bad">{error}</span>}
    </div>
  );
}
