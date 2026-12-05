"use server";

import { createHash } from "node:crypto";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { allowedDomains, isCampusEmail } from "@/lib/config";
import { requireUser } from "@/lib/auth";
import { hit, limitByIp, reset, waitMessage } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/safe-next";
import { createSession, deleteSession, revokeAllSessions } from "@/lib/session";
import { issueVerificationCode, MAX_ATTEMPTS, maskEmail, verifyEmailCode } from "@/lib/verification";

/** The "enter the code" step, shown once a code has been sent. */
export type CodeStep = {
  email: string;
  maskedEmail: string;
  /** Seconds until another code can be sent. */
  resendIn: number;
  /** Changes on every response so the countdown restarts. */
  at: number;
  notice?: string;
  error?: string;
};

export type EmailState = {
  error?: string;
  values?: { email: string };
  code?: CodeStep;
} | undefined;

export type CodeState = {
  error?: string;
  /** Changes on every failed attempt so the code boxes reset. */
  attempt?: number;
  /** Set once the code is accepted and the session exists. */
  signedIn?: { next: string; welcome: boolean };
} | undefined;

/** Rate-limit key for an email, so counters don't store addresses. */
function accountKey(email: string) {
  return createHash("sha256").update(email).digest("base64url").slice(0, 22);
}

/** Lower-cased campus email, or the reason it isn't one. Checked on the server, always. */
function parseCampusEmail(raw: string): { email: string } | { error: string } {
  const parsed = z.email().safeParse(raw.trim().toLowerCase());
  if (!parsed.success) return { error: "Enter a valid email address." };
  if (!isCampusEmail(parsed.data)) {
    const domain = allowedDomains()[0];
    return { error: `Use your BITS email address${domain ? ` (…@${domain})` : ""}.` };
  }
  return { email: parsed.data };
}

/**
 * Step 1 (and "resend"): email a six-digit code to a campus address. Works
 * the same whether or not the student has an account yet.
 */
export async function requestCode(_: EmailState, formData: FormData): Promise<EmailState> {
  const raw = String(formData.get("email") ?? "");
  const values = { email: raw };

  const ipLimited = await limitByIp("login:ip");
  if (!ipLimited.ok) {
    return { error: `Too many attempts from your network. Try again in ${waitMessage(ipLimited.retryAfter)}.`, values };
  }
  const parsed = parseCampusEmail(raw);
  if ("error" in parsed) return { error: parsed.error, values };
  const { email } = parsed;

  const accountLimited = await hit("login:account", accountKey(email));
  if (!accountLimited.ok) {
    return { error: `Too many attempts for this email. Try again in ${waitMessage(accountLimited.retryAfter)}.`, values };
  }

  const issued = await issueVerificationCode(email);
  const step = { email, maskedEmail: maskEmail(email), at: Date.now(), resendIn: issued.resendIn };
  if (issued.ok) return { code: step, values };
  switch (issued.reason) {
    case "cooldown":
      return { code: { ...step, notice: "We sent you a code a moment ago. Check your inbox and spam folder." }, values };
    case "rate_limited":
      return {
        code: { ...step, error: "You've asked for a lot of codes. Use the latest one we sent, or try again later." },
        values,
      };
    case "send_failed":
      return {
        code: {
          ...step,
          error: "We couldn't send the email just now. Please try again in a moment, or contact the site admin if this keeps happening.",
        },
        values,
      };
  }
}

/**
 * Step 2: check the code. On success the account is found or created,
 * marked verified, and signed in on this device.
 */
export async function verifyCode(prev: CodeState, formData: FormData): Promise<CodeState> {
  const attempt = (prev?.attempt ?? 0) + 1;
  const limited = await limitByIp("otp-verify:ip");
  if (!limited.ok) {
    return { error: `Too many attempts from your network. Try again in ${waitMessage(limited.retryAfter)}.`, attempt };
  }

  // The email only says which code to check; the code itself is the proof.
  const parsed = parseCampusEmail(String(formData.get("email") ?? ""));
  if ("error" in parsed) return { error: parsed.error, attempt };
  const code = String(formData.get("otp") ?? "").replace(/\s/g, "");

  const result = await verifyEmailCode(parsed.email, code);
  if (result.ok) {
    await reset("login:account", accountKey(parsed.email));
    await createSession(result.userId);
    refresh(); // the header and pages now show the signed-in student
    return { signedIn: { next: safeNextPath(formData.get("next")), welcome: result.created } };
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
      return { error: `Too many incorrect tries (${MAX_ATTEMPTS}). Send yourself a new code.`, attempt };
    case "no_code":
      return { error: "There's no active code for this email. Send yourself a new one.", attempt };
  }
}

export async function logout() {
  await deleteSession();
  redirect("/");
}

/** Signs the user out on every device, including this one. */
export async function logoutEverywhere() {
  const user = await requireUser();
  await revokeAllSessions(user.id);
  await deleteSession();
  redirect("/login?signedOut=all");
}
