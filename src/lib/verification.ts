import "server-only";
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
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

/** An id in the same style as Prisma's cuid() default: lowercase letters and digits. */
function createId() {
  return `c${Date.now().toString(36)}${randomBytes(12).toString("hex")}`.slice(0, 25);
}

function otpSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not set");
  return secret;
}

/** Keyed hash bound to the email, so a code only ever works for its own address. */
function hashOtp(email: string, code: string) {
  return createHmac("sha256", otpSecret()).update(`email-otp:v2:${email}:${code}`).digest("hex");
}

function hashesMatch(a: string, b: string) {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function generateOtp() {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** A starting display name for a new account; students can change it in their profile. */
export function defaultNameFor(email: string) {
  return email.split("@")[0].slice(0, 60);
}

// ---------------------------------------------------------------------------

export type IssueResult =
  | { ok: true; resendIn: number }
  | { ok: false; reason: "cooldown" | "rate_limited"; resendIn: number }
  | { ok: false; reason: "send_failed"; resendIn: number };

/**
 * Creates a fresh code for the email address, replacing (and so
 * invalidating) any previous one, and emails it. The address needn't have an
 * account yet. The cooldown and hourly cap are checked in the same statement
 * that writes the code, so concurrent requests can't both pass.
 * `email` must already be normalised and checked against the campus domains.
 */
export async function issueVerificationCode(email: string): Promise<IssueResult> {
  const user = await db.user.findUnique({ where: { email }, select: { name: true } });

  const code = generateOtp();
  const otpHash = hashOtp(email, code);

  const written = await db.$queryRaw<{ id: string }[]>`
    INSERT INTO "EmailCode"
      ("id", "email", "otpHash", "expiresAt", "attempts", "lastSentAt", "sendCount", "windowStart", "createdAt")
    VALUES (${randomUUID()}, ${email}, ${otpHash}, ${NOW} + ${TTL}, 0, ${NOW}, 1, ${NOW}, ${NOW})
    ON CONFLICT ("email") DO UPDATE SET
      "otpHash"    = EXCLUDED."otpHash",
      "expiresAt"  = EXCLUDED."expiresAt",
      "attempts"   = 0,
      "lastSentAt" = ${NOW},
      "sendCount"  = CASE WHEN "EmailCode"."windowStart" <= ${NOW} - ${WINDOW}
                          THEN 1 ELSE "EmailCode"."sendCount" + 1 END,
      "windowStart" = CASE WHEN "EmailCode"."windowStart" <= ${NOW} - ${WINDOW}
                          THEN ${NOW} ELSE "EmailCode"."windowStart" END
    WHERE "EmailCode"."lastSentAt" <= ${NOW} - ${COOLDOWN}
      AND ("EmailCode"."windowStart" <= ${NOW} - ${WINDOW}
           OR "EmailCode"."sendCount" < ${MAX_SENDS_PER_HOUR})
    RETURNING "id"`;

  if (written.length === 0) {
    const status = await getVerificationStatus(email);
    const reason = status.limitedUntilWindowEnds ? "rate_limited" : "cooldown";
    return { ok: false, reason, resendIn: status.resendIn };
  }

  const sent = await sendEmail(
    verificationEmail({ to: email, name: user?.name ?? "", code, minutes: OTP_TTL_MINUTES }),
  );
  if (!sent.ok) {
    // Let the student retry straight away; the send still counts toward the hourly cap.
    await db.$executeRaw`
      UPDATE "EmailCode" SET "lastSentAt" = "lastSentAt" - ${COOLDOWN}
      WHERE "email" = ${email} AND "otpHash" = ${otpHash}`;
    const status = await getVerificationStatus(email);
    return { ok: false, reason: "send_failed", resendIn: status.resendIn };
  }
  return { ok: true, resendIn: RESEND_COOLDOWN_SECONDS };
}

// ---------------------------------------------------------------------------

export type VerifyResult =
  | { ok: true; userId: string; created: boolean }
  | { ok: false; reason: "malformed" | "no_code" | "expired" | "too_many_attempts" }
  | { ok: false; reason: "incorrect"; attemptsLeft: number };

/**
 * Checks a code for the email. Every attempt is counted atomically before the
 * comparison, so parallel guesses can't exceed MAX_ATTEMPTS. A correct code
 * is deleted (so it can't be reused) in the same transaction that finds or
 * creates the account and marks it verified; the unique email index means
 * simultaneous verifications can never create two accounts.
 */
export async function verifyEmailCode(email: string, code: string): Promise<VerifyResult> {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "malformed" };

  const [row] = await db.$queryRaw<{ id: string; otpHash: string; attempts: number }[]>`
    UPDATE "EmailCode" SET "attempts" = "attempts" + 1
    WHERE "email" = ${email}
      AND "attempts" < ${MAX_ATTEMPTS}
      AND "expiresAt" > ${NOW}
    RETURNING "id", "otpHash", "attempts"`;

  if (!row) {
    const existing = await db.$queryRaw<{ expired: boolean }[]>`
      SELECT "expiresAt" <= ${NOW} AS "expired" FROM "EmailCode" WHERE "email" = ${email}`;
    if (existing.length === 0) return { ok: false, reason: "no_code" };
    if (existing[0].expired) return { ok: false, reason: "expired" };
    return { ok: false, reason: "too_many_attempts" };
  }

  if (!hashesMatch(row.otpHash, hashOtp(email, code))) {
    const attemptsLeft = MAX_ATTEMPTS - row.attempts;
    return attemptsLeft > 0
      ? { ok: false, reason: "incorrect", attemptsLeft }
      : { ok: false, reason: "too_many_attempts" };
  }

  return db.$transaction(async (tx) => {
    // Matching on the hash too means a code replaced by a resend in the
    // meantime can't be redeemed, and a code can only be consumed once.
    const consumed = await tx.emailCode.deleteMany({ where: { id: row.id, otpHash: row.otpHash } });
    if (consumed.count !== 1) {
      // A parallel request with the same correct code got there first.
      const user = await tx.user.findUnique({ where: { email }, select: { id: true, emailVerified: true } });
      return user?.emailVerified
        ? ({ ok: true, userId: user.id, created: false } as const)
        : ({ ok: false, reason: "expired" } as const);
    }
    const [user] = await tx.$queryRaw<{ id: string; created: boolean }[]>`
      INSERT INTO "User" ("id", "email", "name", "emailVerified", "createdAt")
      VALUES (${createId()}, ${email}, ${defaultNameFor(email)}, true, ${NOW})
      ON CONFLICT ("email") DO UPDATE SET "emailVerified" = true
      RETURNING "id", (xmax = 0) AS "created"`;
    return { ok: true, userId: user.id, created: user.created } as const;
  });
}

// ---------------------------------------------------------------------------

export type VerificationStatus = {
  hasActiveCode: boolean;
  /** Seconds until another code can be sent. */
  resendIn: number;
  limitedUntilWindowEnds: boolean;
};

export async function getVerificationStatus(email: string): Promise<VerificationStatus> {
  const [row] = await db.$queryRaw<
    { active: boolean; cooldown: number; window: number; capped: boolean }[]
  >`
    SELECT
      ("expiresAt" > ${NOW} AND "attempts" < ${MAX_ATTEMPTS}) AS "active",
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("lastSentAt" + ${COOLDOWN} - ${NOW}))))::int AS "cooldown",
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM ("windowStart" + ${WINDOW} - ${NOW}))))::int AS "window",
      ("sendCount" >= ${MAX_SENDS_PER_HOUR} AND "windowStart" > ${NOW} - ${WINDOW}) AS "capped"
    FROM "EmailCode" WHERE "email" = ${email}`;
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
