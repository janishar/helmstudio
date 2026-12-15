"use client";
// Settings › You (plan 62 P5; RedesignHubSystem S1, S11; ModelsSystem M17): Account (name, email, roles, the password
// as a dialog, Sign out), Appearance (the themes) and Memory (the Assistant's memory, yours only).
import { useActionState, useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Check, LogOut, X } from "lucide-react";
import { changePassword, signout, type PasswordState } from "@/app/(auth)/actions";
import { MemoryList } from "@/components/assistant/assistant";
import { countLine } from "@/components/assistant/page";
import { ErrorNote, Modal, PageHeader } from "@/components/kit";
import { useUser } from "@/components/shell";
import type { S } from "@/lib/api";
import { THEMES } from "@/lib/themes";
import { setWaveLook, useWaveLook, type WaveLook } from "@/lib/hydrated";
import { wavePaths, type Col } from "@/lib/timeline-detail";

type MemoryItem = S<"AssistantMemoryItem">;

const PANEL = "panel flex min-w-0 flex-col gap-3.5 px-[18px] pt-4 pb-[18px] max-sm:p-3.5";

/** Account: who you are, the password (Change… opens its dialog) and Sign out. */
export function AccountSection() {
  const user = useUser();
  const [pw, setPw] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Account" />
      <section aria-label="Account" className={`${PANEL} max-w-[560px]`}>
        {user ? (
          <dl className="m-0 grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-ui">
            <dt className="label">Name</dt>
            <dd className="m-0 truncate font-semibold">{user.name}</dd>
            <dt className="label">Email</dt>
            <dd className="mono m-0 truncate text-meta">{user.email}</dd>
            <dt className="label">Roles</dt>
            <dd className="m-0 flex flex-wrap gap-1.5">
              {user.roles.map((r) => (
                <span key={r} className={r === "admin" ? "tag tag-accent" : "tag"}>
                  {r}
                </span>
              ))}
            </dd>
            <dt className="label">Password</dt>
            <dd className="m-0 flex items-center gap-3">
              <span aria-hidden className="mono text-t2">
                ••••••••
              </span>
              <button
                type="button"
                className="chip h-7"
                onClick={() => {
                  setDone(false);
                  setPw(true);
                }}
              >
                Change…
              </button>
            </dd>
          </dl>
        ) : (
          <p className="m-0 text-ui text-t2">Your account can&apos;t be loaded right now.</p>
        )}
        {done && (
          <p role="status" className="m-0 flex items-center gap-2 text-meta text-[var(--t1b)]">
            <Check size={14} strokeWidth={2.5} aria-hidden className="shrink-0 text-a1" />
            Changed · other sessions signed out
          </p>
        )}
      </section>
      <form action={signout} className="self-start">
        <button type="submit" className="chip h-9 gap-2">
          <LogOut size={16} strokeWidth={1.75} aria-hidden /> Sign out
        </button>
      </form>
      <Modal
        open={pw}
        onClose={() => setPw(false)}
        title="Change password"
        width="w-[min(92vw,420px)]"
        foot={{
          actions: (
            <button type="submit" form="pw-form" className="key h-key px-[18px]">
              Change
            </button>
          ),
        }}
      >
        <Password
          onDone={() => {
            setPw(false);
            setDone(true);
          }}
        />
      </Modal>
    </div>
  );
}

/** Appearance: the themes and the waveform look, applied at once on this device. */
export function AppearanceSection() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Appearance" />
      <Appearance />
    </div>
  );
}

/** Memory: what the Assistant keeps about you (yours only; also in its drawer). */
export function MemorySection() {
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Memory">
        {items && <span className="text-meta text-t2">{countLine(items)}</span>}
      </PageHeader>
      <section aria-label="Memory" className={`${PANEL} max-w-[860px]`}>
        <div className="ast inline">
          <MemoryList onItems={setItems} />
        </div>
      </section>
    </div>
  );
}

/** The seven themes as a radio group; each card is painted in its own theme. Applies at once (next-themes keeps it in
 * localStorage). */
function Appearance() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the stored theme is only known in the browser
    setMounted(true);
  }, []);
  const current = mounted ? theme : "forest";
  return (
    <section aria-label="Appearance" className={`${PANEL} max-w-[860px]`}>
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="label pb-2.5">Theme · this device</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
          {THEMES.map((t) => {
            const name = t.label.replace(/ \(light\)$/, "");
            return (
              <label
                key={t.id}
                className="group relative flex cursor-pointer flex-col gap-2 rounded-[16px_16px_16px_6px] bg-s2 px-2 pt-2 pb-2.5 has-checked:shadow-[inset_0_0_0_2px_var(--a1)] has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-t1"
              >
                <input
                  type="radio"
                  name="theme"
                  value={t.id}
                  checked={current === t.id}
                  onChange={() => setTheme(t.id)}
                  className="absolute m-0 h-px w-px opacity-0"
                />
                <span
                  data-theme={t.id}
                  aria-hidden
                  className="flex aspect-[16/8] gap-1.5 overflow-hidden rounded-[10px_10px_10px_4px] bg-ground p-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)] sm:aspect-[16/10]"
                >
                  <span className="w-3 shrink-0 rounded-md bg-s1" />
                  <span className="flex min-w-0 flex-auto flex-col gap-[5px] rounded-[8px_8px_8px_3px] bg-s1 px-2 py-[7px]">
                    <b className="font-display text-sm leading-4 text-t1">Aa</b>
                    <i className="block h-1 w-4/5 rounded-sm bg-t2 opacity-80" />
                    <i className="block h-1 w-[55%] rounded-sm bg-t2 opacity-80" />
                    <span className="mt-auto flex gap-1 text-[11px] leading-[14px] font-semibold">
                      <span className="h-3.5 rounded-full bg-a1 px-1.5 text-on1">Go</span>
                      <span className="h-3.5 rounded-full bg-a2 px-1.5 text-on2">Pick</span>
                    </span>
                  </span>
                </span>
                <span className="flex items-center gap-1.5 px-0.5 text-[13px] font-medium">
                  {name}
                  {name !== t.label && (
                    <small className="text-[11px] font-normal text-t2">light</small>
                  )}
                  <span
                    aria-hidden
                    className="ml-auto hidden size-[18px] place-items-center rounded-full bg-a1 text-on1 group-has-checked:grid"
                  >
                    <Check size={12} strokeWidth={3} />
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <WaveCards />
    </section>
  );
}

/** A sample sound for the Waveform cards (220 columns; 40 bars). */
const SAMPLE: Col[] = Array.from({ length: 220 }, (_, i) => {
  const e = 0.25 + 0.6 * Math.abs(Math.sin(i / 23)) * (0.65 + 0.35 * Math.sin(i / 5.3));
  return [-e * (0.8 + 0.2 * Math.cos(i / 3.1)), e, e * 0.55];
});
const SAMPLE_WAVE = wavePaths(SAMPLE, 100, 48);
const SAMPLE_BARS = Array.from({ length: 40 }, (_, i) => Math.round(SAMPLE[i * 5 + 2][1] * 94));

/** Waveform (plan 76, WaveformLook W1): Wave (the default) or Bars, each card painted in its look; applies at once
 * on this device. */
function WaveCards() {
  const look = useWaveLook();
  const looks: [WaveLook, string][] = [
    ["wave", "Wave"],
    ["bars", "Bars"],
  ];
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="label pb-2.5">Waveform · this device</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        {looks.map(([id, name]) => (
          <label
            key={id}
            className="group relative flex cursor-pointer flex-col gap-2 rounded-[16px_16px_16px_6px] bg-s2 px-2 pt-2 pb-2.5 has-checked:shadow-[inset_0_0_0_2px_var(--a1)] has-focus-visible:outline-2 has-focus-visible:outline-offset-3 has-focus-visible:outline-t1"
          >
            <input
              type="radio"
              name="wave"
              value={id}
              checked={look === id}
              onChange={() => setWaveLook(id)}
              className="absolute m-0 h-px w-px opacity-0"
            />
            <span
              aria-hidden
              className="flex aspect-[16/8] overflow-hidden rounded-[10px_10px_10px_4px] bg-ground p-2 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)] sm:aspect-[16/10]"
            >
              {id === "wave" ? (
                <svg
                  viewBox="0 0 220 100"
                  preserveAspectRatio="none"
                  shapeRendering="crispEdges"
                  className="block h-full flex-1 rounded-xl bg-s1"
                >
                  <path d={SAMPLE_WAVE[0]} fill="color-mix(in srgb, var(--a2) 60%, #000)" />
                  <path d={SAMPLE_WAVE[1]} fill="color-mix(in srgb, var(--a2) 70%, #fff)" />
                </svg>
              ) : (
                <span className="flex h-full flex-1 items-center gap-[2px] rounded-xl bg-s1 px-[2px]">
                  {SAMPLE_BARS.map((h, i) => (
                    <span
                      key={i}
                      className="min-w-[2px] flex-1 rounded-[2px] bg-a2"
                      style={{ height: `${h}%` }}
                    />
                  ))}
                </span>
              )}
            </span>
            <span className="flex items-center gap-1.5 px-0.5 text-[13px] font-medium">
              {name}
              <span
                aria-hidden
                className="ml-auto hidden size-[18px] place-items-center rounded-full bg-a1 text-on1 group-has-checked:grid"
              >
                <Check size={12} strokeWidth={3} />
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Rule line: ✓ met (accent), ✗ broken (red), else grey. */
function Rule({ state, children }: { state?: "ok" | "bad"; children: React.ReactNode }) {
  const tone = state === "ok" ? "text-[var(--t1b)]" : state === "bad" ? "text-bad" : "";
  return (
    <li className={`flex items-center gap-1.5 ${tone}`}>
      {state === "ok" ? (
        <Check size={12} strokeWidth={2.5} aria-hidden className="text-a1" />
      ) : state === "bad" ? (
        <X size={12} strokeWidth={2.5} aria-hidden />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-line" />
      )}
      {children}
    </li>
  );
}

const Err = ({ id, children }: { id: string; children: React.ReactNode }) => (
  <p id={id} className="m-0 text-meta text-bad">
    {children}
  </p>
);

/** The Change password dialog's form (M17): current / new / confirm, checked here first, then by auth_service; its
 * errors under each field, the server's own above the footer. `onDone` once changed. */
function Password({ onDone }: { onDone: () => void }) {
  const [state, action] = useActionState<PasswordState, FormData>(changePassword, undefined);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [cfm, setCfm] = useState("");
  const [tried, setTried] = useState(false);
  // what the server answered, and for which values (typing again clears its marks)
  const [seen, setSeen] = useState<{ s: PasswordState; cur: string; next: string }>();
  if (state !== seen?.s) setSeen({ s: state, cur, next });
  useEffect(() => {
    if (state?.done) onDone();
  }, [state, onDone]);
  const server = seen?.s;
  const wrong = server?.wrong && seen?.cur === cur;
  const common = server?.rule === "common" && seen?.next === next;
  const short = next.length < 10;
  const lengthBad = (tried && short) || (server?.rule === "length" && seen?.next === next);
  const mismatch = tried && cfm !== next;
  const other = tried && !!server?.error && !wrong && !common;
  return (
    <form
      id="pw-form"
      action={action}
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        setTried(true);
        if (!cur || short || cfm !== next) e.preventDefault();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pw-cur" className="label">
          Current
        </label>
        <input
          id="pw-cur"
          name="current"
          className="in aria-invalid:shadow-[inset_0_0_0_2px_var(--bad)]"
          type="password"
          autoComplete="current-password"
          value={cur}
          onChange={(e) => setCur(e.target.value)}
          aria-invalid={(tried && !cur) || wrong || undefined}
          aria-describedby={wrong ? "pw-cur-e" : tried && !cur ? "pw-cur-m" : undefined}
        />
        {tried && !cur && <Err id="pw-cur-m">Enter your current password.</Err>}
        {wrong && (
          <>
            <Err id="pw-cur-e">Current password is incorrect.</Err>
            <p className="m-0 text-meta text-t2">
              5 wrong tries in 15 minutes sign you out here too.
            </p>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pw-new" className="label">
          New
        </label>
        <input
          id="pw-new"
          name="new"
          className="in aria-invalid:shadow-[inset_0_0_0_2px_var(--bad)]"
          type="password"
          autoComplete="new-password"
          maxLength={256}
          value={next}
          onChange={(e) => setNext(e.target.value)}
          aria-invalid={lengthBad || common || undefined}
          aria-describedby="pw-rules"
        />
        <ul
          id="pw-rules"
          className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-meta text-t2"
        >
          <Rule state={lengthBad ? "bad" : next && !short ? "ok" : undefined}>
            At least 10 characters
          </Rule>
          <Rule state={common ? "bad" : tried && next && !short ? "ok" : undefined}>
            Not a common password
          </Rule>
        </ul>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="pw-cfm" className="label">
          Confirm
        </label>
        <input
          id="pw-cfm"
          name="confirm"
          className="in aria-invalid:shadow-[inset_0_0_0_2px_var(--bad)]"
          type="password"
          autoComplete="new-password"
          value={cfm}
          onChange={(e) => setCfm(e.target.value)}
          aria-invalid={mismatch || undefined}
          aria-describedby={mismatch ? "pw-cfm-e" : undefined}
        />
        {mismatch && <Err id="pw-cfm-e">Does not match.</Err>}
      </div>
      {other ? (
        <ErrorNote>Password not changed. {server!.error}</ErrorNote>
      ) : (
        <p className="m-0 text-meta text-t2">Signs you out everywhere else.</p>
      )}
    </form>
  );
}
