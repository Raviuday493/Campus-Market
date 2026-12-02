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
  await db.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await db.$disconnect();
  await mock.close();
});

beforeEach(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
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

/** Pretend `seconds` have passed for this user's verification row. */
async function travel(userId: string, seconds: number) {
  await db.$executeRaw`
    UPDATE "EmailVerification" SET
      "lastSentAt"  = "lastSentAt"  - make_interval(secs => ${seconds}::double precision),
      "windowStart" = "windowStart" - make_interval(secs => ${seconds}::double precision),
      "expiresAt"   = "expiresAt"   - make_interval(secs => ${seconds}::double precision)
    WHERE "userId" = ${userId}`;
}

function wrongCode(code: string) {
  return code === "000000" ? "111111" : "000000";
}

describe("registration and OTP", () => {
  test("1. a new account starts unverified", async () => {
    const user = await makeUser();
    assert.equal(user.emailVerified, false);
  });

  test("2. issuing a code stores only a keyed hash, expiring in 10 minutes", async () => {
    const user = await makeUser();
    const result = await issueVerificationCode(user.id);
    assert.deepEqual(result, { ok: true, resendIn: RESEND_COOLDOWN_SECONDS });

    const code = mock.latestCode(user.email);
    assert.match(code, /^\d{6}$/);
    const row = await db.emailVerification.findUniqueOrThrow({ where: { userId: user.id } });
    assert.match(row.otpHash, /^[0-9a-f]{64}$/);
    assert.ok(!row.otpHash.includes(code));
    assert.equal(row.attempts, 0);
    const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60000;
    assert.ok(Math.abs(minutes - OTP_TTL_MINUTES) < 0.1, `expires after ${minutes} min`);
  });

  test("3. the code is emailed through Resend to the student's address", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const [email] = mock.sentTo(user.email);
    assert.ok(email, "an email was sent");
    assert.deepEqual(email.to, [user.email]);
    assert.equal(email.from, "Campus Marketplace <noreply@test.local>");
    assert.equal(email.authorization, "Bearer re_test_key");
    assert.equal(email.subject, "Verify your Campus Marketplace email");
    const code = mock.latestCode(user.email);
    assert.ok(!email.subject.includes(code), "code is not in the subject");
    assert.ok(email.html.includes(code) && email.text.includes(code));
  });

  test("4. the correct code verifies the account and is consumed", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const result = await verifyEmailCode(user.id, mock.latestCode(user.email));
    assert.deepEqual(result, { ok: true });
    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(fresh.emailVerified, true);
    assert.equal(await db.emailVerification.count({ where: { userId: user.id } }), 0);
  });

  test("5. an incorrect code is rejected and counted", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const result = await verifyEmailCode(user.id, wrongCode(mock.latestCode(user.email)));
    assert.deepEqual(result, { ok: false, reason: "incorrect", attemptsLeft: MAX_ATTEMPTS - 1 });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("5b. malformed input is rejected without using an attempt", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    for (const bad of ["", "12345", "1234567", "abcdef", "12 456"]) {
      assert.deepEqual(await verifyEmailCode(user.id, bad), { ok: false, reason: "malformed" });
    }
    const row = await db.emailVerification.findUniqueOrThrow({ where: { userId: user.id } });
    assert.equal(row.attempts, 0);
  });

  test("6. an expired code is rejected, even when correct", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    await travel(user.id, OTP_TTL_MINUTES * 60 + 1);
    assert.deepEqual(await verifyEmailCode(user.id, code), { ok: false, reason: "expired" });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("7. a used code cannot be used again", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    assert.deepEqual(await verifyEmailCode(user.id, code), { ok: true });
    // Even if the account were somehow unverified again, the old code is gone.
    await db.user.update({ where: { id: user.id }, data: { emailVerified: false } });
    assert.deepEqual(await verifyEmailCode(user.id, code), { ok: false, reason: "no_code" });
  });

  test("8. after five wrong attempts, even the right code is refused", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const r = await verifyEmailCode(user.id, wrongCode(code));
      if (i < MAX_ATTEMPTS) assert.deepEqual(r, { ok: false, reason: "incorrect", attemptsLeft: MAX_ATTEMPTS - i });
      else assert.deepEqual(r, { ok: false, reason: "too_many_attempts" });
    }
    assert.deepEqual(await verifyEmailCode(user.id, code), { ok: false, reason: "too_many_attempts" });
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, false);
  });

  test("9. resending is blocked for 60 seconds, then allowed", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const blocked = await issueVerificationCode(user.id);
    assert.equal(blocked.ok, false);
    assert.equal(!blocked.ok && blocked.reason, "cooldown");
    assert.ok(!blocked.ok && "resendIn" in blocked && blocked.resendIn > 55 && blocked.resendIn <= 60);
    assert.equal(mock.sentTo(user.email).length, 1);

    await travel(user.id, RESEND_COOLDOWN_SECONDS - 5);
    const stillBlocked = await issueVerificationCode(user.id);
    assert.equal(!stillBlocked.ok && stillBlocked.reason, "cooldown");

    await travel(user.id, 5);
    assert.equal((await issueVerificationCode(user.id)).ok, true);
    assert.equal(mock.sentTo(user.email).length, 2);
  });

  test("9b. at most five codes per hour", async () => {
    const user = await makeUser();
    for (let i = 0; i < 5; i++) {
      assert.equal((await issueVerificationCode(user.id)).ok, true, `send ${i + 1}`);
      await db.$executeRaw`UPDATE "EmailVerification" SET "lastSentAt" = "lastSentAt" - interval '61 seconds' WHERE "userId" = ${user.id}`;
    }
    const capped = await issueVerificationCode(user.id);
    assert.equal(!capped.ok && capped.reason, "rate_limited");
    assert.equal(mock.sentTo(user.email).length, 5);
    await db.$executeRaw`UPDATE "EmailVerification" SET "windowStart" = "windowStart" - interval '1 hour' WHERE "userId" = ${user.id}`;
    assert.equal((await issueVerificationCode(user.id)).ok, true, "allowed again after the hour");
  });

  test("10. resending invalidates the previous code and resets attempts", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const first = mock.latestCode(user.email);
    await verifyEmailCode(user.id, wrongCode(first));
    await travel(user.id, RESEND_COOLDOWN_SECONDS);
    await issueVerificationCode(user.id);
    const second = mock.latestCode(user.email);

    const row = await db.emailVerification.findUniqueOrThrow({ where: { userId: user.id } });
    assert.equal(row.attempts, 0);
    if (first !== second) {
      const r = await verifyEmailCode(user.id, first);
      assert.equal(r.ok, false, "old code no longer works");
    }
    assert.deepEqual(await verifyEmailCode(user.id, second), { ok: true });
  });

  test("a code only works for the account it was sent to", async () => {
    const alice = await makeUser();
    const bob = await makeUser();
    await issueVerificationCode(alice.id);
    const aliceCode = mock.latestCode(alice.email);
    assert.deepEqual(await verifyEmailCode(bob.id, aliceCode), { ok: false, reason: "no_code" });

    await issueVerificationCode(bob.id);
    const bobCode = mock.latestCode(bob.email);
    if (aliceCode !== bobCode) {
      assert.equal((await verifyEmailCode(bob.id, aliceCode)).ok, false);
    }
    const both = await db.user.findMany({ where: { id: { in: [alice.id, bob.id] } } });
    assert.ok(both.every((u) => !u.emailVerified));
  });

  test("an already verified account is not sent a code", async () => {
    const user = await makeUser(true);
    assert.deepEqual(await issueVerificationCode(user.id), { ok: false, reason: "already_verified" });
    assert.equal(mock.emails.length, 0);
  });
});

describe("11. concurrency", () => {
  test("20 parallel wrong guesses use exactly five attempts", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => verifyEmailCode(user.id, wrongCode(code))),
    );
    const compared = results.filter((r) => !r.ok && r.reason === "incorrect").length;
    assert.ok(compared <= MAX_ATTEMPTS - 1, `${compared} compared as incorrect`);
    const row = await db.emailVerification.findUniqueOrThrow({ where: { userId: user.id } });
    assert.equal(row.attempts, MAX_ATTEMPTS);
    assert.deepEqual(await verifyEmailCode(user.id, code), { ok: false, reason: "too_many_attempts" });
  });

  test("a burst of 10 correct + 10 wrong attempts can't exceed the limit", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    await Promise.all([
      ...Array.from({ length: 10 }, () => verifyEmailCode(user.id, wrongCode(code))),
      ...Array.from({ length: 10 }, () => verifyEmailCode(user.id, code)),
    ]);
    const row = await db.emailVerification.findUnique({ where: { userId: user.id } });
    // Either a correct guess got in among the first five (verified, row gone) or not.
    if (row) assert.ok(row.attempts <= MAX_ATTEMPTS);
    const verified = (await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified;
    assert.equal(verified, row === null);
  });

  test("parallel submissions of the correct code verify once and consume it", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    const code = mock.latestCode(user.email);
    const results = await Promise.all(Array.from({ length: 5 }, () => verifyEmailCode(user.id, code)));
    assert.ok(results.some((r) => r.ok));
    assert.equal(await db.emailVerification.count({ where: { userId: user.id } }), 0);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified, true);
  });

  test("10 parallel resend requests send exactly one email", async () => {
    const user = await makeUser();
    await issueVerificationCode(user.id);
    await travel(user.id, RESEND_COOLDOWN_SECONDS);
    mock.emails.length = 0;
    const results = await Promise.all(Array.from({ length: 10 }, () => issueVerificationCode(user.id)));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(mock.sentTo(user.email).length, 1);
    // And the one code that was sent is the one that works.
    assert.deepEqual(await verifyEmailCode(user.id, mock.latestCode(user.email)), { ok: true });
  });

  test("10 parallel first sends (no row yet) send exactly one email", async () => {
    const user = await makeUser();
    const results = await Promise.all(Array.from({ length: 10 }, () => issueVerificationCode(user.id)));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.equal(mock.sentTo(user.email).length, 1);
  });
});

describe("email delivery failures", () => {
  test("a Resend error is reported and the cooldown is lifted for a retry", async () => {
    const user = await makeUser();
    mock.failNext(1);
    const r = await issueVerificationCode(user.id);
    assert.equal(!r.ok && r.reason, "send_failed");
    assert.equal(!r.ok && "resendIn" in r && r.resendIn, 0);
    assert.equal((await issueVerificationCode(user.id)).ok, true, "retry allowed straight away");
  });

  test("missing credentials fail safely without sending anything", async () => {
    const user = await makeUser();
    const key = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    try {
      const r = await issueVerificationCode(user.id);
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
      const r = await issueVerificationCode(user.id);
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
