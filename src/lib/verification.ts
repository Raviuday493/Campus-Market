import "server-only";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "./db";
import { sendEmail } from "./email";
import { verificationEmail } from "./emails/verification-email";

export const OTP_TTL_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MAX_SENDS_PER_HOUR = 5;

// All times come from the database clock, in UTC, to match how Prisma stores
// DateTime columns, so app-server clock drift can't stretch any limit.
const NOW = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
// Built from the numeric constants above, never from request data.
const COOLDOWN = Prisma.raw(`interval '${RESEND_COOLDOWN_SECONDS} seconds'`);
const TTL = Prisma.raw(`interval '${OTP_TTL_MINUTES} minutes'`);
const WINDOW = Prisma.sql`interval '1 hour'`;

function otpSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return secret;
}

/** Keyed hash bound to the user, so a code only ever works for its own account. */
function hashOtp(userId: string, code: string) {
  return createHmac("sha256", otpSecret()).update(`email-otp:v1:${userId}:${code}`).digest("hex");
}

function hashesMatch(a: string, b: string) {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function generateOtp() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

// ---------------------------------------------------------------------------

export type IssueResult =
  | { ok: true; resendIn: number }
  | { ok: false; reason: "already_verified" }
  | { ok: false; reason: "cooldown" | "rate_limited"; resendIn: number }
  | { ok: false; reason: "send_failed"; resendIn: number };

/**
 * Creates a fresh code for the user, replacing (and so invalidating) any
 * previous one, and emails it. The cooldown and hourly cap are checked in the
 * same statement that writes the code, so concurrent requests can't both pass.
 */
export async function issueVerificationCode(userId: string): Promise<IssueResult> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true, emailVerified: true },
  });
  if (!user) throw new Error("User not found");
  if (user.emailVerified) return { ok: false, reason: "already_verified" };

  const code = generateOtp();
  const otpHash = hashOtp(userId, code);

  const written = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "EmailVerification"
      ("id", "userId", "otpHash", "expiresAt", "attempts", "lastSentAt", "sendCount", "windowStart", "createdAt")
    VALUES (${randomUUID()}, ${userId}, ${otpHash}, ${NOW} + ${TTL}, 0, ${NOW}, 1, ${NOW}, ${NOW})
    ON CONFLICT ("userId") DO UPDATE SET
      "otpHash"    = EXCLUDED."otpHash",
      "expiresAt"  = EXCLUDED."expiresAt",
      "attempts"   = 0,
      "lastSentAt" = ${NOW},
      "sendCount"  = CASE WHEN "EmailVerification"."windowStart" <= ${NOW} - ${WINDOW}
                          THEN 1 ELSE "EmailVerification"."sendCount" + 1 END,
      "windowStart" = CASE WHEN "EmailVerification"."windowStart" <= ${NOW} - ${WINDOW}
                          THEN ${NOW} ELSE "EmailVerification"."windowStart" END
    WHERE "EmailVerification"."lastSentAt" <= ${NOW} - ${COOLDOWN}
      AND ("EmailVerification"."windowStart" <= ${NOW} - ${WINDOW}
           OR "EmailVerification"."sendCount" < ${MAX_SENDS_PER_HOUR})
    RETURNING "id"`;

  if (written.length === 0) {
    const status = await getVerificationStatus(userId);
    const reason = status.limitedUntilWindowEnds ? "rate_limited" : "cooldown";
    return { ok: false, reason, resendIn: status.resendIn };
  }

  const sent = await sendEmail(
    verificationEmail({ to: user.email, name: user.name, code, minutes: OTP_TTL_MINUTES }),
  );
  if (!sent.ok) {
    // Let the user retry straight away; the send still counts toward the hourly cap.
    await db.$executeRaw`
      UPDATE "EmailVerification" SET "lastSentAt" = "lastSentAt" - ${COOLDOWN}
      WHERE "userId" = ${userId} AND "otpHash" = ${otpHash}`;
    const status = await getVerificationStatus(userId);
    return { ok: false, reason: "send_failed", resendIn: status.resendIn };
  }
  return { ok: true, resendIn: RESEND_COOLDOWN_SECONDS };
}

// ---------------------------------------------------------------------------

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "malformed" | "no_code" | "expired" | "too_many_attempts" }
  | { ok: false; reason: "incorrect"; attemptsLeft: number };

/**
 * Checks a code for the user. Every attempt is counted atomically before the
 * comparison, so parallel guesses can't exceed MAX_ATTEMPTS, and a successful
 * code is deleted in the same transaction that marks the email verified.
 */
export async function verifyEmailCode(userId: string, code: string): Promise<VerifyResult> {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "malformed" };

  const [row] = await db.$queryRaw<{ id: string; otpHash: string; attempts: number }[]>`
    UPDATE "EmailVerification" SET "attempts" = "attempts" + 1
    WHERE "userId" = ${userId}
      AND "attempts" < ${MAX_ATTEMPTS}
      AND "expiresAt" > ${NOW}
    RETURNING "id", "otpHash", "attempts"`;

  if (!row) {
    const existing = await db.$queryRaw<{ expired: boolean; attempts: number }[]>`
      SELECT "expiresAt" <= ${NOW} AS "expired", "attempts"
      FROM "EmailVerification" WHERE "userId" = ${userId}`;
    if (existing.length === 0) return { ok: false, reason: "no_code" };
    if (existing[0].expired) return { ok: false, reason: "expired" };
    return { ok: false, reason: "too_many_attempts" };
  }

  if (!hashesMatch(row.otpHash, hashOtp(userId, code))) {
    const attemptsLeft = MAX_ATTEMPTS - row.attempts;
    return attemptsLeft > 0
      ? { ok: false, reason: "incorrect", attemptsLeft }
      : { ok: false, reason: "too_many_attempts" };
  }

  return db.$transaction(async (tx) => {
    // Matching on the hash too means a code replaced by a resend in the
    // meantime can't be redeemed, and a code can only be consumed once.
    const consumed = await tx.emailVerification.deleteMany({
      where: { id: row.id, otpHash: row.otpHash },
    });
    if (consumed.count === 1) {
      await tx.user.update({ where: { id: userId }, data: { emailVerified: true } });
      return { ok: true } as const;
    }
    const user = await tx.user.findUnique({ where: { id: userId }, select: { emailVerified: true } });
    // A parallel request with the same correct code already finished the job.
    return user?.emailVerified ? ({ ok: true } as const) : ({ ok: false, reason: "expired" } as const);
  });
}

// ---------------------------------------------------------------------------

export type VerificationStatus = {
  hasActiveCode: boolean;
  /** Seconds until another code can be sent. */
  resendIn: number;
  limitedUntilWindowEnds: boolean;
};

export async function getVerificationStatus(userId: string): Promise<VerificationStatus> {
  const [row] = await db.$queryRaw<
    { active: boolean; cooldown: number; window: number; capped: boolean }[]
  >`
    SELECT
      ("expiresAt" > ${NOW} AND "attempts" < ${MAX_ATTEMPTS}) AS "active",
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("lastSentAt" + ${COOLDOWN} - ${NOW}))))::int AS "cooldown",
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("windowStart" + ${WINDOW} - ${NOW}))))::int AS "window",
      ("sendCount" >= ${MAX_SENDS_PER_HOUR} AND "windowStart" > ${NOW} - ${WINDOW}) AS "capped"
    FROM "EmailVerification" WHERE "userId" = ${userId}`;
  if (!row) return { hasActiveCode: false, resendIn: 0, limitedUntilWindowEnds: false };
  const resendIn = row.capped ? Math.max(row.cooldown, row.window) : row.cooldown;
  return { hasActiveCode: row.active, resendIn, limitedUntilWindowEnds: row.capped };
}

/** a•••r@example.com — enough to recognise, without revealing the address. */
export function maskEmail(email: string) {
  const [local, domain] = email.split("@");
  if (!domain) return "•••";
  const shown = local.length <= 2 ? local[0] : `${local[0]}•••${local[local.length - 1]}`;
  return `${shown}${local.length <= 2 ? "•••" : ""}@${domain}`;
}
