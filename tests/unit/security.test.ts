import { CAMPUS_DOMAIN, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { SignJWT } from "jose";
import { db } from "@/lib/db";
import { RULES, hit, hitAll, reset, waitMessage } from "@/lib/rate-limit";
import { normalizeIp } from "@/lib/client-ip";
import { allowedDomains, configProblems, isCampusEmail } from "@/lib/config";
import { normalizePhone, whatsappLink } from "@/lib/phone";
import { escapeLike } from "@/lib/listing-options";
import { signSession, verifySession } from "@/lib/session-token";

assertTestDatabase();

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
});
after(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
  await db.$disconnect();
});

/** Moves a counter's window into the past, as if time had passed. */
async function age(rule: keyof typeof RULES, id: string, seconds: number) {
  await db.$executeRawUnsafe(
    `UPDATE "RateLimit" SET "windowStart" = "windowStart" - interval '${seconds} seconds' WHERE "key" = $1`,
    `${rule}:${id}`,
  );
}

describe("rate limiter", () => {
  beforeEach(async () => {
    await db.$executeRawUnsafe(`TRUNCATE "RateLimit"`);
  });

  test("allows exactly the limit, then blocks with a retry time inside the window", async () => {
    const { limit, windowSeconds } = RULES["login:account"];
    for (let i = 0; i < limit; i++) assert.deepEqual(await hit("login:account", "a"), { ok: true });
    const blocked = await hit("login:account", "a");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.ok(blocked.retryAfter > 0 && blocked.retryAfter <= windowSeconds);
  });

  test("keys are separate per rule and per id", async () => {
    const { limit } = RULES["login:account"];
    for (let i = 0; i < limit; i++) await hit("login:account", "a");
    assert.equal((await hit("login:account", "a")).ok, false);
    assert.equal((await hit("login:account", "b")).ok, true);
    assert.equal((await hit("login:ip", "a")).ok, true);
  });

  test("parallel requests can't exceed the limit", async () => {
    const { limit } = RULES["otp-send:ip"];
    const results = await Promise.all(Array.from({ length: limit * 2 }, () => hit("otp-send:ip", "1.2.3.4")));
    assert.equal(results.filter((r) => r.ok).length, limit);
    const row = await db.rateLimit.findUniqueOrThrow({ where: { key: "otp-send:ip:1.2.3.4" } });
    assert.equal(row.count, limit * 2);
  });

  test("the counter starts over once the window has passed", async () => {
    const { limit, windowSeconds } = RULES["login:account"];
    for (let i = 0; i <= limit; i++) await hit("login:account", "a");
    assert.equal((await hit("login:account", "a")).ok, false);
    await age("login:account", "a", windowSeconds + 1);
    assert.equal((await hit("login:account", "a")).ok, true);
    const row = await db.rateLimit.findUniqueOrThrow({ where: { key: "login:account:a" } });
    assert.equal(row.count, 1);
  });

  test("reset clears a counter", async () => {
    const { limit } = RULES["login:account"];
    for (let i = 0; i <= limit; i++) await hit("login:account", "a");
    await reset("login:account", "a");
    assert.equal((await hit("login:account", "a")).ok, true);
  });

  test("hitAll counts every rule and reports the longest wait", async () => {
    const { limit } = RULES["login:account"];
    for (let i = 0; i < limit; i++) await hit("login:account", "x");
    await age("login:account", "x", 60);
    const result = await hitAll([
      ["login:ip", "9.9.9.9"],
      ["login:account", "x"],
    ]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(result.retryAfter <= RULES["login:account"].windowSeconds - 59);
    const ip = await db.rateLimit.findUniqueOrThrow({ where: { key: "login:ip:9.9.9.9" } });
    assert.equal(ip.count, 1, "the IP hit was still counted");
  });

  test("waitMessage rounds up to minutes", () => {
    assert.equal(waitMessage(5), "a minute");
    assert.equal(waitMessage(60), "a minute");
    assert.equal(waitMessage(61), "2 minutes");
    assert.equal(waitMessage(900), "15 minutes");
  });
});

describe("client IP parsing", () => {
  test("accepts IPv4 and IPv4-mapped IPv6", () => {
    assert.equal(normalizeIp(" 203.0.113.7 "), "203.0.113.7");
    assert.equal(normalizeIp("::ffff:203.0.113.7"), "203.0.113.7");
  });

  test("groups IPv6 addresses by /64", () => {
    assert.equal(normalizeIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:0db8:0001:0002::/64");
    assert.equal(normalizeIp("2001:db8:1:2::1"), "2001:0db8:0001:0002::/64");
    assert.equal(normalizeIp("2001:DB8::"), "2001:0db8:0000:0000::/64");
    assert.equal(normalizeIp("::1"), "0000:0000:0000:0000::/64");
  });

  test("rejects anything that isn't an address", () => {
    for (const bad of [undefined, null, "", "unknown", "1.2.3", "1.2.3.4; DROP", "999.1.1.1", "<script>"]) {
      assert.equal(normalizeIp(bad), null, String(bad));
    }
  });
});

describe("configuration", () => {
  const saved = { ...process.env };
  const restore = () => {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  };
  const good = {
    DATABASE_URL: "postgresql://x",
    SESSION_SECRET: "x".repeat(32),
    ALLOWED_EMAIL_DOMAINS: CAMPUS_DOMAIN,
    RESEND_API_KEY: "re_x",
    EMAIL_FROM: "a@b.c",
    TRUSTED_PROXY_HOPS: "1",
  };

  test("a complete configuration has no problems", () => {
    Object.assign(process.env, good);
    delete process.env.CLIENT_IP_HEADER;
    assert.deepEqual(configProblems(), []);
    restore();
  });

  test("every missing or weak setting is reported", () => {
    const cases: [Partial<Record<keyof typeof good | "CLIENT_IP_HEADER" | "IP_RATE_LIMITS", string>>, RegExp][] = [
      [{ DATABASE_URL: "" }, /DATABASE_URL/],
      [{ SESSION_SECRET: "short" }, /SESSION_SECRET/],
      [{ ALLOWED_EMAIL_DOMAINS: " , " }, /ALLOWED_EMAIL_DOMAINS/],
      [{ RESEND_API_KEY: "" }, /RESEND_API_KEY/],
      [{ EMAIL_FROM: "" }, /EMAIL_FROM/],
      [{ TRUSTED_PROXY_HOPS: "0" }, /CLIENT_IP_HEADER or TRUSTED_PROXY_HOPS/],
    ];
    for (const [change, expected] of cases) {
      Object.assign(process.env, good, change);
      delete process.env.CLIENT_IP_HEADER;
      delete process.env.IP_RATE_LIMITS;
      const problems = configProblems();
      assert.equal(problems.length, 1, JSON.stringify(change));
      assert.match(problems[0], expected);
    }
    restore();
  });

  test("the IP setting can be met by a header or by turning IP limits off", () => {
    Object.assign(process.env, good, { TRUSTED_PROXY_HOPS: "", CLIENT_IP_HEADER: "x-real-ip" });
    assert.deepEqual(configProblems(), []);
    delete process.env.CLIENT_IP_HEADER;
    process.env.IP_RATE_LIMITS = "off";
    assert.deepEqual(configProblems(), []);
    restore();
  });

  test("the campus domain check fails closed and matches whole domains only", () => {
    process.env.ALLOWED_EMAIL_DOMAINS = "";
    assert.deepEqual(allowedDomains(), []);
    assert.equal(isCampusEmail(`a@${CAMPUS_DOMAIN}`), false);
    process.env.ALLOWED_EMAIL_DOMAINS = ` ${CAMPUS_DOMAIN.toUpperCase()} , other.edu`;
    assert.equal(isCampusEmail(`a@${CAMPUS_DOMAIN}`), true);
    assert.equal(isCampusEmail(`A@${CAMPUS_DOMAIN.toUpperCase()}`), true);
    assert.equal(isCampusEmail(`a@evil.${CAMPUS_DOMAIN}`), false);
    assert.equal(isCampusEmail(`a@${CAMPUS_DOMAIN}.evil.com`), false);
    assert.equal(isCampusEmail(`a@evil.com@${CAMPUS_DOMAIN}`), false);
    assert.equal(isCampusEmail(CAMPUS_DOMAIN), false);
    restore();
  });
});

describe("session tokens", () => {
  test("a token round-trips and a tampered one is rejected", async () => {
    const token = await signSession({ userId: "u1", sid: "s1" }, new Date(Date.now() + 60_000));
    assert.deepEqual(await verifySession(token), { userId: "u1", sid: "s1" });
    const [h, p, s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ userId: "u2", sid: "s1" })).toString("base64url");
    assert.equal(await verifySession(`${h}.${forged}.${s}`), null);
    assert.equal(await verifySession(`${h}.${p}.${s.slice(0, -2)}xx`), null);
  });

  test("tokens from before revocable sessions (no sid) are rejected", async () => {
    const key = new TextEncoder().encode(process.env.SESSION_SECRET!);
    const old = await new SignJWT({ userId: "u1" })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(key);
    assert.equal(await verifySession(old), null);
  });

  test("expired tokens and other algorithms are rejected", async () => {
    const expired = await signSession({ userId: "u1", sid: "s1" }, new Date(Date.now() - 1000));
    assert.equal(await verifySession(expired), null);
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(
      '{"userId":"u1","sid":"s1"}',
    ).toString("base64url")}.`;
    assert.equal(await verifySession(none), null);
  });
});

describe("phone numbers", () => {
  test("Indian mobiles are normalised to E.164", () => {
    for (const input of ["9876543210", "98765 43210", "098765-43210", "919876543210", "+91 98765 43210", "0091 9876543210"]) {
      assert.equal(normalizePhone(input), "+919876543210", input);
    }
  });

  test("other countries need a + or 00 prefix", () => {
    assert.equal(normalizePhone("+1 (415) 555-0100"), "+14155550100");
    assert.equal(normalizePhone("0044 20 7946 0958"), "+442079460958");
  });

  test("implausible numbers are rejected", () => {
    for (const bad of ["", "12345", "1234567890", "5876543210", "+91 1234567890", "+0123456789", "abc", "98765432101234567"]) {
      assert.equal(normalizePhone(bad), null, bad);
    }
  });

  test("WhatsApp links use digits only and encode the message", () => {
    assert.equal(
      whatsappLink("098765 43210", "Hi & bye?"),
      "https://wa.me/919876543210?text=Hi%20%26%20bye%3F",
    );
    assert.equal(whatsappLink("not a phone", "x"), null);
    assert.equal(whatsappLink(null, "x"), null);
  });
});

describe("search", () => {
  test("escapeLike escapes wildcards and backslashes", () => {
    assert.equal(escapeLike("100%"), "100\\%");
    assert.equal(escapeLike("a_b"), "a\\_b");
    assert.equal(escapeLike("c:\\d"), "c:\\\\d");
    assert.equal(escapeLike("plain words"), "plain words");
  });

  test("searching for % or _ matches them literally in the database", async () => {
    const user = await db.user.create({
      data: { name: "S", email: `search@${CAMPUS_DOMAIN}`, passwordHash: "x", emailVerified: true },
    });
    const titles = ["100% cotton shirt", "1000 page notebook", "lab_coat size M", "lab coat size L", "path c:\\temp"];
    for (const title of titles) {
      await db.listing.create({
        data: { title, description: "d", price: 1, category: "OTHER", condition: "GOOD", sellerId: user.id },
      });
    }
    const search = async (q: string) =>
      (
        await db.listing.findMany({
          where: { title: { contains: escapeLike(q), mode: "insensitive" } },
          select: { title: true },
          orderBy: { title: "asc" },
        })
      ).map((l) => l.title);
    assert.deepEqual(await search("100%"), ["100% cotton shirt"]);
    assert.deepEqual(await search("%"), ["100% cotton shirt"]);
    assert.deepEqual(await search("lab_"), ["lab_coat size M"]);
    assert.deepEqual(await search("_"), ["lab_coat size M"]);
    assert.deepEqual(await search("c:\\t"), ["path c:\\temp"]);
    assert.deepEqual(await search("LAB"), ["lab coat size L", "lab_coat size M"]);
  });
});
