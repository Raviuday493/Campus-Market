"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { requestCode, verifyCode, type CodeStep } from "@/app/actions/auth";
import { safeNextPath } from "@/lib/safe-next";
import { OtpInput } from "./otp-input";
import { Spinner } from "./submit-button";
import { formatWait, useCountdown } from "./verify-email-form";

function Alert({ children, tone = "error" }: { children: React.ReactNode; tone?: "error" | "info" }) {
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

/**
 * The only way in: enter a BITS email, get a six-digit code, enter it. New
 * students get an account automatically; returning ones are signed back in.
 */
export function EmailSignIn({ domain }: { domain?: string }) {
  const params = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const [state, action, sending] = useActionState(requestCode, undefined);
  // "Change email" hides the code step until a new code is requested.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const step = state?.code && state.code.at !== dismissedAt ? state.code : null;

  if (step) return <VerifyStep step={step} next={next} onChangeEmail={() => setDismissedAt(step.at)} />;

  return (
    <div>
      <h1 className="text-xl font-bold sm:text-2xl">Welcome to Campus Marketplace</h1>
      <p className="mt-1 text-sm text-stone-500">Buy and sell with students from your campus.</p>
      <form action={action} className="mt-5 space-y-4">
        {state?.error ? (
          <Alert>{state.error}</Alert>
        ) : params.get("signedOut") === "all" ? (
          <Alert tone="info">You&apos;ve been logged out on all your devices.</Alert>
        ) : null}
        <div>
          <label className="label" htmlFor="email">
            Enter your BITS email address
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            inputMode="email"
            placeholder={domain ? `f2024xxxx@${domain}` : undefined}
            defaultValue={state?.values?.email}
            className="input"
            aria-invalid={state?.error ? true : undefined}
            aria-describedby="email-help"
          />
          <p id="email-help" className="mt-1 text-xs text-stone-500">
            We&apos;ll email you a code. No password, and no separate sign-up.
          </p>
        </div>
        <button type="submit" disabled={sending} aria-busy={sending} className="btn-primary w-full gap-2 py-2.5">
          {sending && <Spinner />}
          {sending ? "Sending code…" : "Continue"}
        </button>
      </form>
    </div>
  );
}

function VerifyStep({ step, next, onChangeEmail }: { step: CodeStep; next: string; onChangeEmail: () => void }) {
  const router = useRouter();
  const [verifyState, verifyAction, verifying] = useActionState(verifyCode, undefined);
  const [resendState, resendAction, resending] = useActionState(requestCode, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const current = resendState?.code ?? step;
  const resendIn = useCountdown(current.resendIn, current.at);
  const signedIn = verifyState?.signedIn;

  useEffect(() => {
    if (signedIn) router.replace(signedIn.next);
  }, [signedIn, router]);

  if (signedIn) {
    return (
      <div className="py-6 text-center" role="status">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</div>
        <h1 className="mt-3 text-xl font-bold">{signedIn.welcome ? "Welcome aboard!" : "Welcome back!"}</h1>
        <p className="mt-1 text-sm text-stone-500">Your email is verified. Taking you to the marketplace…</p>
      </div>
    );
  }

  const error = resendState?.error ?? verifyState?.error ?? current.error;
  const notice = error
    ? undefined
    : resendState?.code && !current.notice
      ? "We've sent a new code. Older codes no longer work."
      : current.notice;

  return (
    <div>
      <h1 className="text-xl font-bold sm:text-2xl">Verify your email</h1>
      <p className="mt-1 text-sm leading-relaxed text-stone-600">
        We&apos;ve sent a six-digit verification code to your email{" "}
        <span className="font-medium text-stone-900">{current.maskedEmail}</span>. It expires in 10 minutes.
      </p>

      <form ref={formRef} action={verifyAction} className="mt-5 space-y-4">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="email" value={current.email} />
        <div>
          <span id="otp-label" className="label">
            Verification code
          </span>
          <OtpInput
            key={`${verifyState?.attempt ?? 0}-${current.at}`}
            name="otp"
            labelledBy="otp-label"
            disabled={verifying}
            invalid={Boolean(verifyState?.error)}
            onComplete={() => formRef.current?.requestSubmit()}
          />
        </div>
        <button type="submit" disabled={verifying} aria-busy={verifying} className="btn-primary w-full gap-2 py-2.5">
          {verifying && <Spinner />}
          {verifying ? "Verifying…" : "Verify"}
        </button>
      </form>

      <div aria-live="polite" className="mt-3 min-h-5 text-sm">
        {error ? <p className="text-red-600">{error}</p> : notice ? <p className="text-emerald-700">{notice}</p> : null}
      </div>

      <form action={resendAction} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4">
        <input type="hidden" name="email" value={current.email} />
        <p className="text-sm text-stone-500">Didn&apos;t get it? Check spam, or</p>
        <button type="submit" disabled={resending || resendIn > 0} className="btn-secondary">
          {resending ? "Sending…" : resendIn > 0 ? `Resend code in ${formatWait(resendIn)}` : "Resend code"}
        </button>
      </form>
      <p className="mt-4 text-center text-sm">
        <button type="button" onClick={onChangeEmail} className="text-stone-500 underline hover:text-stone-900">
          Change email
        </button>
      </p>
    </div>
  );
}
