"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { Info, Logo } from "@/components/kit";
import { signin, type AuthState } from "./actions";

/** The sign-in card (RedesignPipelinesEntry P12, RedesignAssistantGlobal G13): the logo back to /welcome, Email,
 * Password with its eye, "Wrong email or password" under the password, "Session ended" after a refused session.
 * `next` is where to land afterwards. */
export function SigninForm({ next, ended }: { next?: string; ended?: boolean }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(signin, undefined);
  const [shown, setShown] = useState(false);
  const err = state?.error;
  const wrong = !!err && state?.wrong;
  return (
    <form
      action={action}
      aria-label="Sign in"
      className="relative z-[1] flex w-[400px] max-w-full flex-col gap-4 bg-s1 px-8 pt-8 pb-7"
      style={{
        borderRadius: "36px 36px 36px 14px",
        backgroundImage: "linear-gradient(180deg, rgba(255,255,255,.05), rgba(255,255,255,0) 40%)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,.08), 0 40px 70px -24px color-mix(in srgb, var(--shd) 92%, transparent), 0 12px 24px -12px color-mix(in srgb, var(--shd) 70%, transparent)",
      }}
    >
      <div className="mb-1 flex flex-col gap-1">
        <Link
          href="/welcome"
          className="flex items-center gap-3 self-start"
          aria-label="helmstudio"
        >
          <Logo />
          <span className="font-display text-[26px] font-bold tracking-[-0.02em]">helmstudio</span>
        </Link>
        {ended && !err && <p className="m-0 text-[13px] text-t2">Session ended</p>}
      </div>
      {err && !wrong && (
        <p role="alert" id="form-error" className="rounded-xl bg-s2 px-3 py-2 text-[13px] text-bad">
          {err}
        </p>
      )}
      <input type="hidden" name="next" value={next ?? ""} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="si-email" className="label">
          Email
        </label>
        <input
          id="si-email"
          name="email"
          className="in h-11 text-sm"
          type="email"
          autoComplete="username"
          placeholder="you@studio"
          required
          defaultValue={state?.email}
          aria-describedby={err && !wrong ? "form-error" : undefined}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="si-pass" className="label">
          Password
        </label>
        <span className="relative flex">
          <input
            id="si-pass"
            name="password"
            className={`in h-11 w-full pr-11 text-sm ${wrong ? "ring-[1.5px] ring-bad ring-inset" : ""}`}
            type={shown ? "text" : "password"}
            autoComplete="current-password"
            required
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? "form-error" : undefined}
          />
          <button
            type="button"
            className="ghost absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-lg p-0 text-t2"
            aria-label="Show"
            aria-pressed={shown}
            onClick={() => setShown((v) => !v)}
          >
            {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
        </span>
        {wrong && (
          <p role="alert" id="form-error" className="m-0 text-[12px] text-bad">
            {err}
          </p>
        )}
      </div>
      <button type="submit" className="key mt-1 h-[50px] text-[15px]" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="mt-1 flex items-center justify-center text-[13px] text-t2">
        No account? Ask your admin.
        <Info>
          There is no public sign-up. The admin creates every account and resets forgotten
          passwords.
        </Info>
      </p>
    </form>
  );
}
