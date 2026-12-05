import { CAMPUS_DOMAIN, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { startMockResend } from "../helpers/mock-resend";
import { db } from "@/lib/db";
import {
  MAX_ATTEMPTS,
  OTP_TTL_MINUTES,
  RESEND_COOLDOWN_SECONDS,
  issueVerificationCode,
  maskEmail,
  verifyEmailCode,
} from "@/lib/verification";
import { safeNextPath } from "@/lib/safe-next";
import { verificationEmail } from "@/lib/emails/verification-email";

assertTestDatabase();

let mock: Awaited<ReturnType<typeof startMockResend>>;
const logged: string[] = [];
const original = { log: console.log, warn: console.warn, error: console.error };

before(async () => {
  mock = await startMockResend();
  process.env.RESEND_API_BASE_URL = mock.url;
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.EMAIL_FROM = "Campus Marketplace <noreply@test.local>";
  // Capture everything the code under test logs, to prove no OTP leaks there.
  for (const level of ["log", "warn", "error"] as const) {
    console[level] = (...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
      original[level](...args);
    };
  }
});

after(async () => {
  Object.assign(console, original);
  await db.$executeRawUnsafe(`TRUNCATE "User", "EmailCode" CASCADE`);
  await db.$disconnect();
  await mock.close();
});

beforeEach(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "EmailCode" CASCADE`);
  mock.emails.length = 0;
});

let n = 0;
async function makeUser(verified = false) {
  n++;
  return db.user.create({
    data: {
      name: `Test Student ${n}`,
      email: `student${n}@${CAMPUS_DOMAIN}`,
      passwordHash: "x",
      emailVerified: verified,
    },
  });
}

/** Pretend `seconds` have passed for this email's code. */
async function travel(email: string, seconds: number) {
  await db.$executeRaw`
    UPDATE "EmailCode" SET
      "lastSentAt"  = "lastSentAt"  - make_interval(secs => ${seconds}::double precision),
      "windowStart" = "windowStart" - make_interval(secs => ${seconds}::double precision),
      "expiresAt"   = "expiresAt"   - make_interval(secs => ${seconds}::double precision)
    WHERE "email" = ${email}`;
}

function wrongCode(code: string) {
  return code === "000000" ? "111111" : "000000";
}

describe("registration and OTP", () => {
  test("1. a first-time email gets a code, and its account is created only once the code is verified", async () => {
    const email = `newcomer@${CAMPUS_DOMAIN}`;
    assert.equal((await issueVerificationCode(email)).ok, true);
    assert.equal(await db.user.count({ where: { email } }), 0, "no account just for asking");

    const result = await verifyEmailCode(email, mock.latestCode(email));
    assert.ok(result.ok);
    assert.equal(result.created, true);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    assert.equal(user.id, result.userId);
    assert.equal(user.emailVerified, true);
    assert.equal(user.name, "newcomer");
    assert.equal(user.passwordHash, null);
  });

  test("1b. an existing email signs in to its existing account, never a duplicate", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const result = await verifyEmailCode(user.email, mock.latestCode(user.email));
    assert.ok(result.ok);
    assert.equal(result.userId, user.id);
    assert.equal(result.created, false);
    assert.equal(await db.user.count({ where: { email: user.email } }), 1);
    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(fresh.name, user.name, "existing details are kept");
  });

  test("2. issuing a code stores only a keyed hash, expiring in 10 minutes", async () => {
    const user = await makeUser();
    const result = await issueVerificationCode(user.email);
    assert.deepEqual(result, { ok: true, resendIn: RESEND_COOLDOWN_SECONDS });

    const code = mock.latestCode(user.email);
    assert.match(code, /^\d{6}$/);
    const row = await db.emailCode.findUniqueOrThrow({ where: { email: user.email } });
    assert.match(row.otpHash, /^[0-9a-f]{64}$/);
    assert.ok(!row.otpHash.includes(code));
    assert.equal(row.attempts, 0);
    const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60000;
    assert.ok(Math.abs(minutes - OTP_TTL_MINUTES) < 0.1, `expires after ${minutes} min`);
  });

  test("3. the code is emailed through Resend to the student's address", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const [email] = mock.sentTo(user.email);
    assert.ok(email, "an email was sent");
    assert.deepEqual(email.to, [user.email]);
    assert.equal(email.from, "Campus Marketplace <noreply@test.local>");
    assert.equal(email.authorization, "Bearer re_test_key");
    assert.equal(email.subject, "Your Campus Marketplace verification code");
    const code = mock.latestCode(user.email);
    assert.ok(!email.subject.includes(code), "code is not in the subject");
    assert.ok(email.html.includes(code) && email.text.includes(code));
  });

  test("4. the correct code verifies the account and is consumed", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const result = await verifyEmailCode(user.email, mock.latestCode(user.email));
    assert.equal((result).ok, true);
    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(fresh.emailVerified, true);
    assert.equal(await db.emailCode.count({ where: { email: user.email } }), 0);
  });

  test("5. an incorrect code is rejected and counted", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const result = await verifyEmailCode(user.email, wrongCode(mock.latestCode(user.email)));
    assert.deepEqual(result, { ok: false, reason: "incorrect", attemptsLeft: MAX_ATTEMPTS - 1 });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("5b. malformed input is rejected without using an attempt", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    for (const bad of ["", "12345", "1234567", "abcdef", "12 456"]) {
      assert.deepEqual(await verifyEmailCode(user.email, bad), { ok: false, reason: "malformed" });
    }
    const row = await db.emailCode.findUniqueOrThrow({ where: { email: user.email } });
    assert.equal(row.attempts, 0);
  });

  test("6. an expired code is rejected, even when correct", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    await travel(user.email, OTP_TTL_MINUTES * 60 + 1);
    assert.deepEqual(await verifyEmailCode(user.email, code), { ok: false, reason: "expired" });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("7. a used code cannot be used again", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    assert.equal((await verifyEmailCode(user.email, code)).ok, true);
    // Even if the account were somehow unverified again, the old code is gone.
    await db.user.update({ where: { id: user.id }, data: { emailVerified: false } });
    assert.deepEqual(await verifyEmailCode(user.email, code), { ok: false, reason: "no_code" });
  });

  test("8. after five wrong attempts, even the right code is refused", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const r = await verifyEmailCode(user.email, wrongCode(code));
      if (i < MAX_ATTEMPTS) assert.deepEqual(r, { ok: false, reason: "incorrect", attemptsLeft: MAX_ATTEMPTS - i });
      else assert.deepEqual(r, { ok: false, reason: "too_many_attempts" });
    }
    assert.deepEqual(await verifyEmailCode(user.email, code), { ok: false, reason: "too_many_attempts" });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("9. resending is blocked for 60 seconds, then allowed", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const blocked = await issueVerificationCode(user.email);
    assert.equal(blocked.ok, false);
    assert.equal(!blocked.ok && blocked.reason, "cooldown");
    assert.ok(!blocked.ok && "resendIn" in blocked && blocked.resendIn > 55 && blocked.resendIn <= 60);
    assert.equal(mock.sentTo(user.email).length, 1);

    await travel(user.email, RESEND_COOLDOWN_SECONDS - 5);
    const stillBlocked = await issueVerificationCode(user.email);
    assert.equal(!stillBlocked.ok && stillBlocked.reason, "cooldown");

    await travel(user.email, 5);
    assert.equal((await issueVerificationCode(user.email)).ok, true);
    assert.equal(mock.sentTo(user.email).length, 2);
  });

  test("9b. at most five codes per hour", async () => {
    const user = await makeUser();
    for (let i = 0; i < 5; i++) {
      assert.equal((await issueVerificationCode(user.email)).ok, true, `send ${i + 1}`);
      await db.$executeRaw`UPDATE "EmailCode" SET "lastSentAt" = "lastSentAt" - interval '61 seconds' WHERE "email" = ${user.email}`;
    }
    const capped = await issueVerificationCode(user.email);
    assert.equal(!capped.ok && capped.reason, "rate_limited");
    assert.equal(mock.sentTo(user.email).length, 5);
    await db.$executeRaw`UPDATE "EmailCode" SET "windowStart" = "windowStart" - interval '1 hour' WHERE "email" = ${user.email}`;
    assert.equal((await issueVerificationCode(user.email)).ok, true, "allowed again after the hour");
  });

  test("10. resending invalidates the previous code and resets attempts", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const first = mock.latestCode(user.email);
    await verifyEmailCode(user.email, wrongCode(first));
    await travel(user.email, RESEND_COOLDOWN_SECONDS);
    await issueVerificationCode(user.email);
    const second = mock.latestCode(user.email);

    const row = await db.emailCode.findUniqueOrThrow({ where: { email: user.email } });
    assert.equal(row.attempts, 0);
    if (first !== second) {
      const r = await verifyEmailCode(user.email, first);
      assert.equal(r.ok, false, "old code no longer works");
    }
    assert.equal((await verifyEmailCode(user.email, second)).ok, true);
  });

  test("a code only works for the account it was sent to", async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    await issueVerificationCode(alice.email);
    const aliceCode = mock.latestCode(alice.email);
    assert.deepEqual(await verifyEmailCode(bob.email, aliceCode), { ok: false, reason: "no_code" });

    await issueVerificationCode(bob.email);
    const bobCode = mock.latestCode(bob.email);
    if (aliceCode !== bobCode) {
      assert.equal((await verifyEmailCode(bob.email, aliceCode)).ok, false);
    }
    const both = await db.user.findMany({ where: { id: { in: [alice.id, bob.id] } } });
    assert.ok(both.every((u) => !u.emailVerified));
  });

  test("a verified student gets a code too: that's how returning students sign in", async () => {
    const user = await makeUser(true);
    assert.equal((await issueVerificationCode(user.email)).ok, true);
    const result = await verifyEmailCode(user.email, mock.latestCode(user.email));
    assert.ok(result.ok && result.userId === user.id);
  });
});

describe("automatic accounts", () => {
  test("simultaneous correct submissions for a new email create exactly one account", async () => {
    const email = `race@${CAMPUS_DOMAIN}`;
    await issueVerificationCode(email);
    const code = mock.latestCode(email);
    const results = await Promise.all(Array.from({ length: 8 }, () => verifyEmailCode(email, code)));
    const ok = results.filter((r) => r.ok);
    assert.ok(ok.length >= 1);
    assert.equal(new Set(ok.map((r) => r.ok && r.userId)).size, 1, "all point at the same account");
    assert.equal(await db.user.count({ where: { email } }), 1);
    assert.equal(await db.emailCode.count({ where: { email } }), 0, "code consumed");
  });

  test("an account created in between (e.g. by another device) is reused", async () => {
    const email = `between@${CAMPUS_DOMAIN}`;
    await issueVerificationCode(email);
    const code = mock.latestCode(email);
    const made = await db.user.create({ data: { email, name: "Already Here" } });
    const result = await verifyEmailCode(email, code);
    assert.ok(result.ok && result.userId === made.id && !result.created);
    assert.equal(await db.user.count({ where: { email } }), 1);
  });

  test("a code for one address can't create or open another account", async () => {
    const a = `first@${CAMPUS_DOMAIN}`;
    const b = `second@${CAMPUS_DOMAIN}`;
    await issueVerificationCode(a);
    assert.deepEqual(await verifyEmailCode(b, mock.latestCode(a)), { ok: false, reason: "no_code" });
    assert.equal(await db.user.count({ where: { email: { in: [a, b] } } }), 0);
  });

  test("wrong, expired and reused codes never create an account", async () => {
    const email = `careful@${CAMPUS_DOMAIN}`;
    await issueVerificationCode(email);
    const code = mock.latestCode(email);
    assert.equal((await verifyEmailCode(email, wrongCode(code))).ok, false);
    await travel(email, OTP_TTL_MINUTES * 60 + 1);
    assert.deepEqual(await verifyEmailCode(email, code), { ok: false, reason: "expired" });
    assert.equal(await db.user.count({ where: { email } }), 0);
  });
});

describe("11. concurrency", () => {
  test("20 parallel wrong guesses use exactly five attempts", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => verifyEmailCode(user.email, wrongCode(code))),
    );
    const compared = results.filter((r) => !r.ok && r.reason === "incorrect").length;
    assert.ok(compared <= MAX_ATTEMPTS - 1, `${compared} compared as incorrect`);
    const row = await db.emailCode.findUniqueOrThrow({ where: { email: user.email } });
    assert.equal(row.attempts, MAX_ATTEMPTS);
    assert.deepEqual(await verifyEmailCode(user.email, code), { ok: false, reason: "too_many_attempts" });
  });

  test("a burst of 10 correct + 10 wrong attempts can't exceed the limit", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    await Promise.all([
      ...Array.from({ length: 10 }, () => verifyEmailCode(user.email, wrongCode(code))),
      ...Array.from({ length: 10 }, () => verifyEmailCode(user.email, code)),
    ]);
    const row = await db.emailCode.findUnique({ where: { email: user.email } });
    // Either a correct guess got in among the first five (verified, row gone) or not.
    if (row) assert.ok(row.attempts <= MAX_ATTEMPTS);
    const verified = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified;
    assert.equal(verified, row === null);
  });

  test("parallel submissions of the correct code verify once and consume it", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    const code = mock.latestCode(user.email);
    const results = await Promise.all(Array.from({ length: 5 }, () => verifyEmailCode(user.email, code)));
    assert.ok(results.some((r) => r.ok));
    assert.equal(await db.emailCode.count({ where: { email: user.email } }), 0);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, true);
  });

  test("10 parallel resend requests send exactly one email", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.email);
    await travel(user.email, RESEND_COOLDOWN_SECONDS);
    mock.emails.length = 0;
    const results = await Promise.all(Array.from({ length: 10 }, () => issueVerificationCode(user.email)));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(mock.sentTo(user.email).length, 1);
    // And the one code that was sent is the one that works.
    assert.equal((await verifyEmailCode(user.email, mock.latestCode(user.email))).ok, true);
  });

  test("10 parallel first sends (no row yet) send exactly one email", async () => {
    const user = await makeUser();
    const results = await Promise.all(Array.from({ length: 10 }, () => issueVerificationCode(user.email)));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(mock.sentTo(user.email).length, 1);
  });
});

describe("email delivery failures", () => {
  test("a Resend error is reported and the cooldown is lifted for a retry", async () => {
    const user = await makeUser();
    mock.failNext(1);
    const r = await issueVerificationCode(user.email);
    assert.equal(!r.ok && r.reason, "send_failed");
    assert.equal(!r.ok && "resendIn" in r && r.resendIn, 0);
    assert.equal((await issueVerificationCode(user.email)).ok, true, "retry allowed straight away");
  });

  test("missing credentials fail safely without sending anything", async () => {
    const user = await makeUser();
    const key = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    try {
      const r = await issueVerificationCode(user.email);
      assert.equal(!r.ok && r.reason, "send_failed");
      assert.equal(mock.emails.length, 0);
    } finally {
      process.env.RESEND_API_KEY = key;
    }
  });

  test("RESEND_API_BASE_URL can't point outside this machine", async () => {
    const user = await makeUser();
    const url = process.env.RESEND_API_BASE_URL;
    process.env.RESEND_API_BASE_URL = "https://evil.example";
    try {
      const r = await issueVerificationCode(user.email);
      assert.equal(!r.ok && r.reason, "send_failed");
      assert.equal(mock.emails.length, 0);
      assert.ok(logged.some((l) => l.includes("may only point at a local test server")));
    } finally {
      process.env.RESEND_API_BASE_URL = url;
    }
  });
});

describe("helpers", () => {
  test("no code sent during these tests ever appeared in a log line", () => {
    const codes = mock.history.map((e) => e.text.match(/\b(\d{6})\b/)![1]);
    assert.ok(codes.length > 20, `checked ${codes.length} codes`);
    assert.ok(logged.length > 0, "some lines were logged (failure paths)");
    for (const line of logged) {
      for (const code of codes) assert.ok(!line.includes(code), `log line contains a code: ${line}`);
    }
  });

  test("maskEmail hides most of the local part", () => {
    assert.equal(maskEmail("f20240009@pilani.bits-pilani.ac.in"), "f•••9@pilani.bits-pilani.ac.in");
    assert.equal(maskEmail("ab@x.in"), "a•••@x.in");
  });

  test("safeNextPath blocks open redirects", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "/\t/evil.example", "javascript:alert(1)", "", null]) {
      assert.equal(safeNextPath(bad), "/", String(bad));
    }
    assert.equal(safeNextPath("/listings/abc?x=1"), "/listings/abc?x=1");
  });

  test("the email escapes the student's name", () => {
    const msg = verificationEmail({ to: "a@b.c", name: "<img src=x onerror=alert(1)>", code: "123456", minutes: 10 });
    assert.ok(!msg.html.includes("<img src=x"));
  });
});
