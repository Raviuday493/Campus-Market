"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { limitByIp, waitMessage } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/safe-next";
import {
  issueVerificationCode,
  MAX_ATTEMPTS,
  verifyEmailCode,
} from "@/lib/verification";

export type VerifyState = {
  error?: string;
  /** Changes on every failed attempt so the code boxes reset. */
  attempt?: number;
} | undefined;

export type ResendState = {
  message?: string;
  error?: string;
  /** Seconds until the resend button unlocks again. */
  resendIn?: number;
  /** Changes on every response so the countdown restarts. */
  at?: number;
} | undefined;

// Both actions act on the signed-in user only: no email or user id is taken
// from the request, so one account can never touch another's code.

export async function verifyEmail(prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const user = await requireUser("/verify-email");
  const next = safeNextPath(formData.get("next"));
  if (user.emailVerified) redirect(next);

  const attempt = (prev?.attempt ?? 0) + 1;
  const limited = await limitByIp("otp-verify:ip");
  if (!limited.ok) {
    return { error: `Too many attempts from your network. Try again in ${waitMessage(limited.retryAfter)}.`, attempt };
  }

  const code = String(formData.get("otp") ?? "").replace(/\s/g, "");
  const result = await verifyEmailCode(user.id, code);
  if (result.ok) {
    // The shared header still shows "Verify email"; re-render it.
    refresh();
    redirect(next);
  }

  switch (result.reason) {
    case "malformed":
      return { error: "Enter the 6-digit code from the email.", attempt };
    case "incorrect":
      return {
        error: `That code isn't right. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left.`,
        attempt,
      };
    case "expired":
      return { error: "This code has expired. Send yourself a new one.", attempt };
    case "too_many_attempts":
      return {
        error: `Too many incorrect tries (${MAX_ATTEMPTS}). Send yourself a new code.`,
        attempt,
      };
    case "no_code":
      return { error: "There's no active code. Send yourself a new one.", attempt };
  }
}

export async function resendVerificationCode(): Promise<ResendState> {
  const user = await requireUser("/verify-email");
  if (user.emailVerified) redirect("/");

  const at = Date.now();
  const limited = await limitByIp("otp-send:ip");
  if (!limited.ok) {
    return {
      error: `Too many code requests from your network. Try again in ${waitMessage(limited.retryAfter)}.`,
      resendIn: limited.retryAfter,
      at,
    };
  }

  const result = await issueVerificationCode(user.id);
  if (result.ok) {
    return { message: "We've sent a new code. Older codes no longer work.", resendIn: result.resendIn, at };
  }
  switch (result.reason) {
    case "already_verified":
      redirect("/");
    case "cooldown":
      return { error: "Please wait before asking for another code.", resendIn: result.resendIn, at };
    case "rate_limited":
      return {
        error: "You've asked for a lot of codes. Try again a little later.",
        resendIn: result.resendIn,
        at,
      };
    case "send_failed":
      return {
        error: "We couldn't send the email just now. Please try again in a moment.",
        resendIn: result.resendIn,
        at,
      };
  }
}
