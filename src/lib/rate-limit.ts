import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { getClientIp } from "./client-ip";
import { db } from "./db";

type Rule = { limit: number; windowSeconds: number };

/**
 * Limits per client IP are generous on purpose: a campus network can put
 * hundreds of students behind one public address. The tight limits are per
 * account (failed logins per email, codes per user), so one noisy client can't
 * lock everyone out, and nothing is ever blocked for longer than its window.
 */
export const RULES = {
  "login:ip": { limit: 100, windowSeconds: 15 * 60 },
  "login:account": { limit: 10, windowSeconds: 15 * 60 },
  "signup:ip": { limit: 30, windowSeconds: 60 * 60 },
  "otp-send:ip": { limit: 60, windowSeconds: 60 * 60 },
  "otp-verify:ip": { limit: 120, windowSeconds: 15 * 60 },
} as const satisfies Record<string, Rule>;

export type RuleName = keyof typeof RULES;
export type LimitResult = { ok: true } | { ok: false; retryAfter: number };

// Database clock in UTC, matching how Prisma stores DateTime columns.
const NOW = Prisma.sql`(now() AT TIME ZONE 'UTC')`;

function windowSql(rule: Rule) {
  // Built from the constants above, never from request data.
  return Prisma.raw(`interval '${rule.windowSeconds} seconds'`);
}

/**
 * Counts one hit against `rule` for `id` and says whether it is allowed. The
 * read and the increment are a single statement, so concurrent requests from
 * any number of app instances can't slip past the limit.
 */
export async function hit(rule: RuleName, id: string): Promise<LimitResult> {
  const r = RULES[rule];
  const key = `${rule}:${id}`;
  const w = windowSql(r);
  const [row] = await db.$queryRaw<{ count: number; retry: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart") VALUES (${key}, 1, ${NOW})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" <= ${NOW} - ${w}
                     THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" <= ${NOW} - ${w}
                     THEN ${NOW} ELSE "RateLimit"."windowStart" END
    RETURNING "count",
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("windowStart" + ${w} - ${NOW}))))::int AS "retry"`;

  // Occasionally clear out long-expired counters.
  if (Math.random() < 0.01) {
    await db.$executeRaw`DELETE FROM "RateLimit" WHERE "windowStart" < ${NOW} - interval '1 day'`;
  }
  return row.count <= r.limit ? { ok: true } : { ok: false, retryAfter: row.retry };
}

/** Clears a counter, e.g. failed logins after a successful one. */
export async function reset(rule: RuleName, id: string) {
  await db.rateLimit.deleteMany({ where: { key: `${rule}:${id}` } });
}

/** Checks several limits; all are counted, and the longest wait wins. */
export async function hitAll(checks: [RuleName, string][]): Promise<LimitResult> {
  const results = await Promise.all(checks.map(([rule, id]) => hit(rule, id)));
  const blocked = results.filter((r): r is { ok: false; retryAfter: number } => !r.ok);
  return blocked.length
    ? { ok: false, retryAfter: Math.max(...blocked.map((b) => b.retryAfter)) }
    : { ok: true };
}

/**
 * Counts a hit against `ipRule` for the requesting client, plus any extra
 * per-account checks. The IP check is skipped when the IP can't be trusted
 * (see client-ip.ts); the account checks always run.
 */
export async function limitByIp(ipRule: RuleName, extra: [RuleName, string][] = []) {
  const ip = await getClientIp();
  return hitAll(ip ? [[ipRule, ip], ...extra] : extra);
}

export function waitMessage(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? "a minute" : `${minutes} minutes`;
}
