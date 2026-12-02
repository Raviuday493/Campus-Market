"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { login, signup } from "@/app/actions/auth";
import { safeNextPath } from "@/lib/safe-next";
import { FieldError, invalidProps } from "./field-error";
import { SubmitButton } from "./submit-button";

function useNext() {
  return safeNextPath(useSearchParams().get("next"), "");
}

function withNext(path: string, next: string) {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

function FormAlert({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${
        tone === "error" ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"
      }`}
    >
      {children}
    </p>
  );
}

export function LoginForm() {
  const next = useNext();
  const signedOutAll = useSearchParams().get("signedOut") === "all";
  const [state, action] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      {state?.error ? (
        <FormAlert>{state.error}</FormAlert>
      ) : signedOutAll ? (
        <FormAlert tone="info">You&apos;ve been logged out on all your devices.</FormAlert>
      ) : null}
      <div>
        <label className="label" htmlFor="email">Campus email</label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          defaultValue={state?.values?.email}
          className="input"
          aria-invalid={state?.error ? true : undefined}
        />
      </div>
      <div>
        <label className="label" htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="input"
          aria-invalid={state?.error ? true : undefined}
        />
      </div>
      <SubmitButton pendingText="Logging in…" className="btn-primary w-full py-2.5">
        Log in
      </SubmitButton>
      <p className="text-center text-sm text-stone-500">
        New here?{" "}
        <Link href={withNext("/signup", next)} className="font-medium text-stone-900 underline">
          Create an account
        </Link>
      </p>
    </form>
  );
}

export function SignupForm({ domains }: { domains: string[] }) {
  const next = useNext();
  const [state, action] = useActionState(signup, undefined);
  const v = state?.values;
  const e = state?.fieldErrors;
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      {state?.error && <FormAlert>{state.error}</FormAlert>}
      <div>
        <label className="label" htmlFor="name">Full name</label>
        <input
          id="name"
          name="name"
          required
          autoComplete="name"
          defaultValue={v?.name}
          className="input"
          {...invalidProps("name", e?.name)}
        />
        <FieldError id="name-error" errors={e?.name} />
      </div>
      <div>
        <label className="label" htmlFor="email">Campus email</label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder={domains[0] ? `you@${domains[0]}` : undefined}
          defaultValue={v?.email}
          className="input"
          {...invalidProps("email", e?.email)}
        />
        <FieldError id="email-error" errors={e?.email} />
        {!e?.email && <p className="mt-1 text-xs text-stone-500">We&apos;ll email you a code to confirm it&apos;s you.</p>}
      </div>
      <div>
        <label className="label" htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          className="input"
          {...invalidProps("password", e?.password)}
        />
        <FieldError id="password-error" errors={e?.password} />
        {!e?.password && <p className="mt-1 text-xs text-stone-500">At least 8 characters.</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="phone">
            WhatsApp number <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="98765 43210"
            defaultValue={v?.phone}
            className="input"
            {...invalidProps("phone", e?.phone)}
          />
          <FieldError id="phone-error" errors={e?.phone} />
        </div>
        <div>
          <label className="label" htmlFor="hostel">
            Hostel / Bhawan <span className="font-normal text-stone-500">(optional)</span>
          </label>
          <input
            id="hostel"
            name="hostel"
            defaultValue={v?.hostel}
            className="input"
            {...invalidProps("hostel", e?.hostel)}
          />
          <FieldError id="hostel-error" errors={e?.hostel} />
        </div>
      </div>
      <p className="text-xs text-stone-500">
        Verified students who open your listings can see your email, and your WhatsApp number if you add one.
      </p>
      <SubmitButton pendingText="Creating account…" className="btn-primary w-full py-2.5">
        Create account
      </SubmitButton>
      <p className="text-center text-sm text-stone-500">
        Already have an account?{" "}
        <Link href={withNext("/login", next)} className="font-medium text-stone-900 underline">
          Log in
        </Link>
      </p>
    </form>
  );
}
