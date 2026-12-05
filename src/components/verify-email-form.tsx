"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { resendVerificationCode, verifyEmail } from "@/app/actions/verification";
import { OtpInput } from "./otp-input";

/**
 * Counts down `seconds`, restarting whenever `resetKey` changes. Timed from
 * when this browser got the response, so a phone whose clock is off by a few
 * minutes still shows the right wait.
 */
export function useCountdown(seconds: number, resetKey: unknown) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const end = Date.now() + seconds * 1000;
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [seconds, resetKey]);
  return left;
}

export function formatWait(s: number) {
  return s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s}s`;
}

export function VerifyEmailForm({
  maskedEmail,
  next,
  hasActiveCode,
  initialResendIn,
  sendFailed,
}: {
  maskedEmail: string;
  next: string;
  hasActiveCode: boolean;
  initialResendIn: number;
  sendFailed: boolean;
}) {
  const [verifyState, verifyAction, verifying] = useActionState(verifyEmail, undefined);
  const [resendState, resendAction, resending] = useActionState(resendVerificationCode, undefined);
  const [mountedAt] = useState(() => Date.now());
  const formRef = useRef<HTMLFormElement>(null);

  const resendIn = useCountdown(
    resendState?.resendIn ?? initialResendIn,
    resendState?.at ?? mountedAt,
  );
  const codeSent = hasActiveCode || Boolean(resendState?.message);
  const notice = resendState?.message;
  const error =
    resendState?.error ??
    verifyState?.error ??
    (sendFailed && !resendState ? "We couldn't send the email. Use the button below to try again." : undefined);

  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-stone-600">
        {codeSent ? (
          <>
            We sent a 6-digit code to <span className="font-medium text-stone-900">{maskedEmail}</span>. It
            expires in 10 minutes.
          </>
        ) : (
          <>
            Your email <span className="font-medium text-stone-900">{maskedEmail}</span> isn&apos;t verified
            yet. Verify it to post listings and see sellers&apos; contact details.
          </>
        )}
      </p>

      {codeSent && (
        <form ref={formRef} action={verifyAction} className="space-y-4">
          <input type="hidden" name="next" value={next} />
          <div>
            <span id="otp-label" className="label">
              Verification code
            </span>
            <OtpInput
              // Fresh, empty boxes after every failed try or new code.
              key={`${verifyState?.attempt ?? 0}-${resendState?.at ?? 0}`}
              name="otp"
              labelledBy="otp-label"
              disabled={verifying}
              invalid={Boolean(verifyState?.error)}
              onComplete={() => formRef.current?.requestSubmit()}
            />
          </div>
          <button type="submit" disabled={verifying} className="btn-primary w-full py-2.5">
            {verifying ? "Verifying…" : "Verify email"}
          </button>
        </form>
      )}

      <div aria-live="polite" className="min-h-5 text-sm">
        {error ? (
          <p className="text-red-600">{error}</p>
        ) : notice ? (
          <p className="text-emerald-700">{notice}</p>
        ) : null}
      </div>

      <form action={resendAction} className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4">
        <p className="text-sm text-stone-500">
          {codeSent ? "Didn't get it? Check spam, or" : "Ready when you are."}
        </p>
        <button
          type="submit"
          disabled={resending || resendIn > 0}
          className={codeSent ? "btn-secondary" : "btn-primary"}
        >
          {resending
            ? "Sending…"
            : resendIn > 0
              ? `Resend code in ${formatWait(resendIn)}`
              : codeSent
                ? "Resend code"
                : "Send verification code"}
        </button>
      </form>

      <p className="text-center text-sm">
        <Link href="/" className="text-stone-500 underline hover:text-stone-900">
          Skip for now and browse listings
        </Link>
      </p>
    </div>
  );
}
