"use client";
// Edit code shot (plan 59 phase 4; docs/mock/CodeShots.dc.html frame 5; design system CodeShot): a code take edited by
// its writer with one line (Change), or re-rendered from its own code (no Change: 0 tokens), with its options, text,
// size, fps and length; the cost on the key. Opened from any screen's take menu (takeActions) and Made with's Edit….
// One screen: options as tiles, the credits the only list that scrolls.
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { Modal } from "@/components/kit";
import { Switch, Tile } from "@/components/create/form";
import {
  CodeMark,
  LengthChip,
  Rows,
  SoundChip,
  fieldOf,
  useCodeStyles,
  usePlan,
} from "@/components/create/code";
import {
  FPS,
  SIZES,
  costText,
  editBody,
  editForm,
  editStyle,
  optionRaw,
  optionRules,
  optionValues,
  pickOption,
  soundOf,
  type CodeForm,
  type CodeManifest,
  type Credit,
  type Sound,
} from "@/lib/code";
import type { Raw } from "@/lib/workflow";

type Style = S<"CodeStyle">;

/** The dialog: `change` opens it with Change (Edit code shot…), else without (Re-render…). */
export function CodeEdit({
  take,
  title,
  change: withChange,
  onClose,
}: {
  take: string;
  title?: string;
  change: boolean;
  onClose: () => void;
}) {
  const [got, setGot] = useState<
    { m: CodeManifest; thumb?: string; sound: Sound } | { error: string } | null
  >(null);
  const { styles, error: stylesError } = useCodeStyles(true);
  useEffect(() => {
    let stop = false;
    Promise.all([
      ok(api.GET("/v1/studio/takes/{take_id}/code", { params: { path: { take_id: take } } })),
      ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: take } } })).catch(
        () => null,
      ),
    ])
      .then(
        ([b, t]) =>
          !stop &&
          setGot({
            m: b.manifest as CodeManifest,
            thumb: t?.thumb_url,
            sound: t?.code?.sound ?? "off",
          }),
      )
      .catch((e) => !stop && setGot({ error: message(e) }));
    return () => {
      stop = true;
    };
  }, [take]);
  const m = got && "m" in got ? got.m : null;
  const on = m
    ? styles?.find((s) => s.pack === m.style.pack && s.name === m.style.name)
    : undefined;
  const heading = (
    <span className="flex min-w-0 items-center gap-2.5">
      {got && "thumb" in got && safeUrl(got.thumb) && (
        <img
          src={safeUrl(got.thumb)}
          alt=""
          className="h-9 w-16 shrink-0 rounded-md object-cover"
        />
      )}
      <span className="truncate">{withChange ? "Edit code shot" : "Re-render"}</span>
      {m && <CodeMark>{on?.title ?? m.style.name}</CodeMark>}
    </span>
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={title ?? "Edit code shot"}
      heading={heading}
      width="w-[720px]"
    >
      {(got && "error" in got) || stylesError ? (
        <p role="alert" className="m-0 text-[13px] text-bad">
          {got && "error" in got ? got.error : stylesError}
        </p>
      ) : m && styles ? (
        <EditForm
          take={take}
          m={m}
          base={editStyle(m, on)}
          on={on}
          sound={got && "sound" in got ? got.sound : "off"}
          withChange={withChange}
          onClose={onClose}
        />
      ) : (
        <p className="m-0 text-[13px] text-t2">Loading…</p>
      )}
    </Modal>
  );
}

function EditForm({
  take,
  m,
  base,
  on,
  sound,
  withChange,
  onClose,
}: {
  take: string;
  m: CodeManifest;
  /** the take's Sound (plan 59 phase 6) */
  sound: Sound;
  /** the style as the take was made (its manifest's options) */
  base: Style;
  /** the style on now (a change needs it; its options are the ones the writer's edit is checked against) */
  on?: Style;
  withChange: boolean;
  onClose: () => void;
}) {
  const [form, setForm] = useState<CodeForm>(() => ({ ...editForm(m, base), sound }));
  // what its Sound chip can make: the style's, else (its pack off) what the take was made with
  const sounds = {
    sound:
      on?.sound ??
      (sound === "music_effects" ? ["music", "effects"] : sound === "music" ? ["music"] : []),
  } as Pick<Style, "sound">;
  // sent only when changed: absent is the take's
  const asked = soundOf(form.sound, sounds);
  const soundAsked = asked !== sound ? asked : undefined;
  const [change, setChange] = useState("");
  // with a change the server checks options against the style on now (one that dropped an option drops it here too)
  const style = change.trim() && on ? { ...base, options: on.options } : base;
  const [pop, setPop] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const path = usePathname();
  const { errors } = optionValues(style, form);
  const rules = optionRules(style, form);
  const bad = style.options.find((p) => errors[p.name]);
  const why =
    change.trim() && !on
      ? "Style is off: Plugins"
      : bad
        ? `${bad.label ?? bad.name}: ${errors[bad.name]}`
        : (rules[0]?.text ?? null);
  const plan = usePlan(
    why ? null : editBody(style, form, change, true, soundAsked),
    (body) =>
      ok(
        api.POST("/v1/studio/takes/{take_id}/code-edit", {
          params: { path: { take_id: take } },
          body,
        }),
      ) as Promise<S<"RunPlan">>,
  );
  const fits = plan?.plan?.code?.fits ?? plan?.error ?? null;
  const line = why ?? fits ?? (plan?.plan?.code ? costText(plan.plan.code) : "");
  async function send() {
    setBusy(true);
    setError("");
    try {
      const run = await ok(
        api.POST("/v1/studio/takes/{take_id}/code-edit", {
          params: { path: { take_id: take } },
          body: editBody(style, form, change, false, soundAsked),
        }),
      );
      onClose();
      // the new shot is watched in Create, in the take's session
      if (path !== "/") router.push(`/?s=${encodeURIComponent((run as S<"Run">).session_id)}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const set = (name: string, r: Raw) => setForm(pickOption(style, form, name, r));
  const sizeOn = (w: number, h: number) => form.width === w && form.height === h;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!why && !fits && !busy) void send();
      }}
      className="flex flex-col gap-4"
    >
      {withChange && (
        <label className="flex flex-col gap-1.5">
          <span className="heading flex items-center">
            Change
            <span className="grow" />
            <span className="font-normal">optional</span>
          </span>
          <input
            autoFocus
            aria-label="Change"
            placeholder="What to change"
            maxLength={2000}
            value={change}
            onChange={(e) => setChange(e.target.value)}
            className="h-11 rounded-[10px] border-0 bg-s1 px-2.5 text-[14px] text-t1 outline-0 placeholder:text-t2"
          />
        </label>
      )}
      {style.options.length > 0 && (
        <section aria-label="Options" className="flex flex-col gap-1.5">
          <h3 className="heading">Options</h3>
          <div className="grid grid-cols-5 gap-2">
            {style.options.map((p) => {
              const f = fieldOf(p, `edit.${p.name}`);
              const raw = optionRaw(p, form);
              return p.type === "bool" ? (
                <Switch
                  key={f.key}
                  f={f}
                  raw={raw}
                  onChange={(_, r) => set(p.name, r)}
                  error={errors[p.name]}
                />
              ) : (
                <Tile
                  key={f.key}
                  f={f}
                  raw={raw}
                  error={errors[p.name]}
                  open={pop === f.key}
                  setOpen={setPop}
                  onChange={(_, r) => set(p.name, r)}
                />
              );
            })}
          </div>
          {rules.map((r) => (
            <p key={r.name + r.text} role="alert" className="m-0 text-[12px] text-bad">
              {r.text}
            </p>
          ))}
        </section>
      )}
      {style.texts.length > 0 && (
        <section aria-label="Text" className="flex flex-col gap-1.5">
          <h3 className="heading">Text</h3>
          {style.texts.map((t) =>
            t.rows ? (
              <Rows
                key={t.name}
                t={t}
                height="max-h-[160px]"
                rows={(form.texts[t.name] as Credit[] | undefined) ?? []}
                set={(rows) => setForm({ ...form, texts: { ...form.texts, [t.name]: rows } })}
              />
            ) : (
              <input
                key={t.name}
                aria-label={t.label}
                placeholder={t.label}
                maxLength={t.max}
                value={(form.texts[t.name] as string | undefined) ?? ""}
                onChange={(e) =>
                  setForm({ ...form, texts: { ...form.texts, [t.name]: e.target.value } })
                }
                className="cs-fld"
              />
            ),
          )}
        </section>
      )}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Size, fps, length and sound"
      >
        {SIZES.map(([w, h]) => (
          <button
            key={`${w}x${h}`}
            type="button"
            className="opt bevel mono text-[12px]"
            aria-pressed={sizeOn(w, h)}
            onClick={() => setForm({ ...form, width: w, height: h })}
          >
            {w} × {h}
          </button>
        ))}
        <span className="w-2.5" />
        {FPS.map((n) => (
          <button
            key={n}
            type="button"
            className="opt bevel text-[13px]"
            aria-pressed={form.fps === n}
            onClick={() => setForm({ ...form, fps: n })}
          >
            {n} fps
          </button>
        ))}
        <span className="w-2.5" />
        <LengthChip
          id="edit-length"
          value={form.length}
          onChange={(length) => setForm({ ...form, length })}
          open={pop === "edit-length"}
          setOpen={setPop}
        />
        <SoundChip
          id="edit-sound"
          value={form.sound}
          style={sounds}
          onChange={(v) => setForm({ ...form, sound: v })}
          open={pop === "edit-sound"}
          setOpen={setPop}
        />
      </div>
      {error && (
        <p role="alert" className="m-0 text-[13px] text-bad">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2.5">
        <span className="grow" />
        <button
          type="button"
          className="bevel h-11 rounded-[10px] border border-s5 bg-s3 px-4 text-[13px] font-medium"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="key flex h-12 flex-col items-center justify-center gap-px bg-a2 px-6 text-[var(--on2)]"
          disabled={busy || !!why || !!fits}
        >
          <span className="text-sm">
            {busy ? "Sending…" : change.trim() ? "Edit" : "Re-render"}
          </span>
          {!busy && line && <span className="mono text-[11px] font-medium">{line}</span>}
        </button>
      </div>
    </form>
  );
}
