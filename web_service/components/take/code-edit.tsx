"use client";
// Edit code shot (plan 59 phase 4; docs/mock/CodeShots.dc.html frame 5; design system CodeShot): a code take edited by
// its writer with one line (Change), or re-rendered from its own code (no Change: 0 tokens), with its options, text,
// size, fps and length; the cost on the key. Opened from any screen's take menu (takeActions) and Made with's Edit….
// One screen: options as tiles, the credits the only list that scrolls. API 1.138: a take made on a board has only
// the change line (its settings are its block's).
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { Skeleton, Modal } from "@/components/kit";
import { openMenu } from "@/components/context-menu";

/** A size by its height ("720p", "1080p", "4K"). */
const sizeName = (w: number, h: number) => (Math.min(w, h) >= 2160 ? "4K" : `${Math.min(w, h)}p`);
import { CodeOptions, CodeTexts } from "@/components/create/code-form";
import { CodeMark, LengthChip, SoundChip, useCodeStyles, usePlan } from "@/components/create/code";
import {
  FPS,
  SIZES,
  costText,
  editBody,
  editForm,
  editStyle,
  optionRules,
  optionValues,
  soundOf,
  type CodeForm,
  type CodeManifest,
  type Sound,
} from "@/lib/code";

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
    { m: CodeManifest; thumb?: string; sound: Sound; board: boolean } | { error: string } | null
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
            board: t?.place?.kind === "magic",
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
          board={got && "board" in got ? got.board : false}
          withChange={withChange}
          onClose={onClose}
        />
      ) : (
        <Skeleton rows={4} />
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
  board,
  withChange,
  onClose,
}: {
  take: string;
  m: CodeManifest;
  /** API 1.138: made on a board: its settings are the block's (studio: 422), so only the change line */
  board: boolean;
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
  const why = board
    ? null
    : change.trim() && !on
      ? "Style is off: Plugins"
      : bad
        ? `${bad.label ?? bad.name}: ${errors[bad.name]}`
        : (rules[0]?.text ?? null);
  const body = (plan: boolean): S<"CodeEdit"> =>
    board
      ? { ...(change.trim() && { change: change.trim() }), ...(plan && { plan: true }) }
      : editBody(style, form, change, plan, soundAsked);
  const plan = usePlan(
    why ? null : body(true),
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
          body: body(false),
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
          <span className="heading">Change</span>
          <input
            autoFocus
            aria-label="Change"
            placeholder="What to change"
            maxLength={2000}
            value={change}
            onChange={(e) => setChange(e.target.value)}
            className="h-11 rounded-field border-0 bg-s1 px-2.5 text-[14px] text-t1 outline-0 placeholder:text-t2"
          />
        </label>
      )}
      {board ? (
        <p className="m-0 text-[13px] text-t2">On its board</p>
      ) : (
        <>
          <CodeOptions
            style={style}
            form={form}
            setForm={setForm}
            prefix="edit"
            cols="grid-cols-5"
            heading="h3"
            gap="gap-1.5"
            open={pop}
            setOpen={setPop}
          />
          <CodeTexts
            style={style}
            form={form}
            setForm={setForm}
            height="max-h-[160px]"
            heading="h3"
            gap="gap-1.5"
          />
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Size, fps, length and sound"
          >
            {/* TakeDialogs G18: Size and fps as chips (RedesignCreate S3), each a menu of its picks */}
            <button
              type="button"
              className="chip"
              aria-haspopup="menu"
              onClick={(e) =>
                openMenu(e, {
                  title: "Size",
                  items: SIZES.map(([w, h]) => ({
                    label: sizeName(w, h),
                    meta: `${w} × ${h}`,
                    checked: sizeOn(w, h),
                    onPick: () => setForm({ ...form, width: w, height: h }),
                  })),
                })
              }
            >
              <span className="text-t2">Size</span>
              {sizeName(form.width, form.height)} ▾
            </button>
            <button
              type="button"
              className="chip"
              aria-haspopup="menu"
              onClick={(e) =>
                openMenu(e, {
                  title: "fps",
                  items: FPS.map((n) => ({
                    label: String(n),
                    checked: form.fps === n,
                    onPick: () => setForm({ ...form, fps: n }),
                  })),
                })
              }
            >
              <span className="text-t2">fps</span>
              {form.fps} ▾
            </button>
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
        </>
      )}
      {error && (
        <p role="alert" className="m-0 text-[13px] text-bad">
          {error}
        </p>
      )}
      {/* G18: the shared footer; the key says what it costs ("Re-render · 0 tokens"), a reason greys it */}
      <div className="mfoot">
        {(why || fits) && <span className="mfoot-st truncate">{line}</span>}
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="key" disabled={busy || !!why || !!fits}>
          {busy ? "Sending…" : change.trim() ? "Edit" : "Re-render"}
          {!busy && line && !why && !fits ? ` · ${line}` : ""}
        </button>
      </div>
    </form>
  );
}
