// Phase 2: rate limits, revocable sessions, security headers, bug fixes and
// responsive layout, against the production build.
import { CAMPUS_DOMAIN, TEST_DATABASE_URL, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PrismaClient } from "@/generated/prisma/client";
import { startApp } from "../helpers/app-server";
import { addSessionFor, loginWithCode } from "../helpers/browser-auth";

assertTestDatabase();

const PORT = Number(process.env.E2E_PORT_2 ?? 3312);
const B = `http://localhost:${PORT}`;
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const SHOTS = process.env.E2E_SCREENSHOTS;
// Mirrors RULES in src/lib/rate-limit.ts (a server-only module); the unit tests
// check the limiter itself, these check each action is wired to it.
const RULES = {
  "login:ip": { limit: 100 },
  "login:account": { limit: 10 },
  "signup:ip": { limit: 30 },
} as const;

let app: Awaited<ReturnType<typeof startApp>>;
let browser: Browser;
const contexts: BrowserContext[] = [];

type Student = { id: string; name: string; email: string };
async function makeStudent(key: string, opts: { verified?: boolean; phone?: string } = {}): Promise<Student> {
  const s = {
    name: `${key[0].toUpperCase()}${key.slice(1)} Tester`,
    email: `hard.${key}@${CAMPUS_DOMAIN}`,
  };
  const { id } = await db.user.create({
    data: {
      name: s.name,
      email: s.email,
      emailVerified: opts.verified ?? true,
      phone: opts.phone,
    },
  });
  return { id, ...s };
}

async function newPage(width = 1280, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  contexts.push(ctx);
  return ctx.newPage();
}

async function go(page: Page, pathname: string) {
  const res = await page.goto(B + pathname);
  await page.waitForLoadState("networkidle");
  return res;
}

const login = (page: Page, s: Student) => loginWithCode(page, B, s.email, app.mock.latestCode);

async function openMenu(page: Page) {
  await page.getByRole("button", { name: /^Account menu for / }).click();
}

async function sessionCookie(page: Page) {
  const c = (await page.context().cookies()).find((c) => c.name === "session");
  assert.ok(c, "has a session cookie");
  return c.value;
}

type CapturedAction = { id: string; url: string; contentType: string; body: Buffer };
function captureActions(page: Page) {
  const seen: CapturedAction[] = [];
  page.on("request", (r) => {
    const id = r.headers()["next-action"];
    const body = r.postDataBuffer();
    if (id && body) seen.push({ id, url: r.url(), contentType: r.headers()["content-type"], body });
  });
  return seen;
}

/** Sends a captured Server Action again, as if from another client. */
async function replay(
  action: CapturedAction,
  opts: { cookie?: string; forwardedFor?: string; swap?: [string, string] } = {},
) {
  let body = action.body;
  if (opts.swap) body = Buffer.from(body.toString("latin1").split(opts.swap[0]).join(opts.swap[1]), "latin1");
  const res = await fetch(action.url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "next-action": action.id,
      "content-type": action.contentType,
      accept: "text/x-component",
      origin: B,
      ...(opts.cookie ? { cookie: `session=${opts.cookie}` } : {}),
      ...(opts.forwardedFor ? { "x-forwarded-for": opts.forwardedFor } : {}),
    },
    body: new Uint8Array(body),
  });
  return { status: res.status, text: await res.text() };
}

async function listingFor(sellerId: string, title: string, extra: { status?: "ACTIVE" | "SOLD" } = {}) {
  return db.listing.create({
    data: {
      title,
      description: "A listing created by the hardening tests.",
      price: 450,
      category: "BOOKS",
      condition: "GOOD",
      sellerId,
      ...extra,
    },
  });
}

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
  app = await startApp(PORT);
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
});

after(async () => {
  for (const ctx of contexts) await ctx.close().catch(() => {});
  await browser?.close();
  await app?.stop();
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
  await db.$disconnect();
});

// ---------------------------------------------------------------------------

describe("HTTP hardening", () => {
  test("security headers are sent and X-Powered-By is not", async () => {
    for (const p of ["/", "/login", "/no-such-page"]) {
      const res = await fetch(B + p);
      const h = res.headers;
      assert.equal(h.get("x-powered-by"), null, p);
      const csp = h.get("content-security-policy") ?? "";
      for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
        assert.ok(csp.includes(d), `${p} CSP has ${d}`);
      }
      assert.ok(!csp.includes("unsafe-eval"), "no unsafe-eval in production");
      assert.equal(h.get("x-frame-options"), "DENY");
      assert.equal(h.get("x-content-type-options"), "nosniff");
      assert.equal(h.get("referrer-policy"), "strict-origin-when-cross-origin");
      assert.ok(h.get("permissions-policy")?.includes("camera=()"));
      assert.ok(h.get("strict-transport-security")?.includes("max-age="));
    }
  });

  test("the app works under its CSP (no blocked scripts or styles)", async () => {
    const page = await newPage();
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
    });
    await go(page, "/");
    await go(page, "/signup");
    await page.fill("#name", "x");
    assert.deepEqual(violations, []);
  });

  test("a missing listing returns a real 404, an existing one 200", async () => {
    const owner = await makeStudent("owner404");
    const listing = await listingFor(owner.id, "Real listing for status check");
    const ok = await fetch(`${B}/listings/${listing.id}`);
    assert.equal(ok.status, 200);
    for (const id of ["cmissing000000000000000000", "not-an-id", "%27%20or%201%3D1", "x".repeat(300)]) {
      const res = await fetch(`${B}/listings/${id}`);
      assert.equal(res.status, 404, id);
      const html = await res.text();
      assert.ok(html.includes("couldn&#x27;t find that") || html.includes("couldn't find that"), id);
      assert.ok(html.includes("noindex"), `${id} is noindex`);
    }
    const deleted = await listingFor(owner.id, "Soon deleted");
    await db.listing.delete({ where: { id: deleted.id } });
    assert.equal((await fetch(`${B}/listings/${deleted.id}`)).status, 404);
  });

  test("an unknown page returns 404 with the styled page", async () => {
    const res = await fetch(`${B}/definitely/not/here`);
    assert.equal(res.status, 404);
    assert.ok((await res.text()).includes("Browse listings"));
  });
});

// ---------------------------------------------------------------------------

describe("revocable sessions", () => {
  test("a copied session cookie stops working after logout", async () => {
    const s = await makeStudent("copier");
    const page = await newPage();
    await login(page, s);
    const cookie = await sessionCookie(page);

    // A second browser holding a copy of the cookie is signed in...
    const thief = await newPage();
    await thief.context().addCookies([{ name: "session", value: cookie, url: B }]);
    await go(thief, "/my-listings");
    assert.equal(new URL(thief.url()).pathname, "/my-listings");

    // ...until the real user logs out.
    await openMenu(page);
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await page.getByRole("link", { name: "Log in" }).waitFor();
    assert.equal(await db.session.count({ where: { userId: s.id } }), 0);

    await go(thief, "/my-listings");
    assert.equal(new URL(thief.url()).pathname, "/login");
    await go(thief, "/");
    assert.equal(await thief.getByRole("link", { name: "Log in" }).count(), 1);
  });

  test("a revoked cookie can't call Server Actions directly", async () => {
    const s = await makeStudent("revoked");
    const listing = await listingFor(s.id, "Revocation target");
    const page = await newPage();
    await login(page, s);
    const cookie = await sessionCookie(page);
    const actions = captureActions(page);
    await go(page, `/listings/${listing.id}`);
    await page.getByRole("button", { name: /^Mark as sold/ }).click();
    await page.getByRole("button", { name: /^Mark as available/ }).waitFor();
    const markAction = actions.at(-1)!;
    await page.getByRole("button", { name: /^Mark as available/ }).click();
    await page.getByRole("button", { name: /^Mark as sold/ }).waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listing.id } })).status, "ACTIVE");

    await db.session.deleteMany({ where: { userId: s.id } }); // as a logout elsewhere would
    await replay(markAction, { cookie });
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listing.id } })).status, "ACTIVE");
  });

  test("'Log out of all devices' signs out every other browser too", async () => {
    const s = await makeStudent("everywhere");
    const laptop = await newPage();
    const phone = await newPage(375, 800);
    await login(laptop, s);
    await login(phone, s);
    assert.equal(await db.session.count({ where: { userId: s.id } }), 2);
    const other = await makeStudent("bystander");
    const bystander = await newPage();
    await login(bystander, other);

    await openMenu(laptop);
    await laptop.getByRole("button", { name: "Log out of all devices" }).click();
    await laptop.waitForURL(/\/login\?signedOut=all/);
    await laptop.getByText("You've been logged out on all your devices.").waitFor();

    assert.equal(await db.session.count({ where: { userId: s.id } }), 0);
    await go(phone, "/sell");
    assert.equal(new URL(phone.url()).pathname, "/login");
    // Other students are unaffected.
    await go(bystander, "/my-listings");
    assert.equal(new URL(bystander.url()).pathname, "/my-listings");
  });

  test("logging in again after logout works and creates a fresh session", async () => {
    const s = await makeStudent("again");
    const page = await newPage();
    await login(page, s);
    const first = await sessionCookie(page);
    await openMenu(page);
    await page.getByRole("button", { name: "Log out", exact: true }).click();
    await page.getByRole("link", { name: "Log in" }).waitFor();
    await login(page, s);
    assert.notEqual(await sessionCookie(page), first);
    assert.equal(await db.session.count({ where: { userId: s.id } }), 1);
  });

  test("the session cookie is httpOnly and SameSite=Lax", async () => {
    const s = await makeStudent("cookie");
    const page = await newPage();
    await login(page, s);
    const c = (await page.context().cookies()).find((c) => c.name === "session")!;
    assert.equal(c.httpOnly, true);
    assert.equal(c.sameSite, "Lax");
    assert.equal(await page.evaluate(() => document.cookie.includes("session=")), false);
  });
});

// ---------------------------------------------------------------------------

describe("rate limits", () => {
  test("sign-ups are limited per client IP; a spoofed left-most X-Forwarded-For is ignored", async () => {
    const page = await newPage();
    const actions = captureActions(page);
    await go(page, "/signup");
    await page.fill("#name", "Limit Tester");
    await page.fill("#email", "someone@not-campus.example");
    await page.click('form button[type="submit"]');
    await page.getByText("Use your BITS email").waitFor();
    const signupAction = actions.at(-1)!;

    const { limit } = RULES["signup:ip"];
    for (let i = 0; i < limit; i++) {
      // The client controls everything left of the proxy's entry; it changes every time.
      const r = await replay(signupAction, { forwardedFor: `198.51.100.${i}, 203.0.113.10` });
      assert.ok(r.text.includes("Use your BITS email"), `attempt ${i + 1} is processed`);
    }
    const blocked = await replay(signupAction, { forwardedFor: "198.51.100.250, 203.0.113.10" });
    assert.ok(blocked.text.includes("Too many sign-ups from your network. Try again in"));
    assert.ok(!blocked.text.includes("Use your BITS email"), "blocked before any other work");

    // Another network is unaffected.
    const elsewhere = await replay(signupAction, { forwardedFor: "203.0.113.11" });
    assert.ok(elsewhere.text.includes("Use your BITS email"));
  });

  test("code requests are limited per account, from any IP, and only one email goes out", async () => {
    const victim = await makeStudent("victim");
    const page = await newPage();
    const actions = captureActions(page);
    await go(page, "/login");
    await page.fill("#email", victim.email);
    await page.click('form button[type="submit"]');
    await page.getByLabel("Digit 1 of 6").waitFor();
    const requestAction = actions.at(-1)!;

    const { limit } = RULES["login:account"];
    for (let i = 1; i < limit; i++) {
      const r = await replay(requestAction, { forwardedFor: `203.0.113.${100 + i}` });
      assert.ok(r.text.includes("We sent you a code a moment ago"), `attempt ${i + 1}`);
    }
    const locked = await replay(requestAction, { forwardedFor: "203.0.113.200" });
    assert.ok(locked.text.includes("Too many sign-in attempts. Try again in 15 minutes."));
    assert.equal(app.mock.sentTo(victim.email).length, 1, "the inbox isn't flooded");

    // The browser is blocked too until the window ends.
    await go(page, "/login");
    await page.fill("#email", victim.email);
    await page.click('form button[type="submit"]');
    await page.getByText("Too many sign-in attempts").waitFor();

    // An email with no account is limited the same way.
    const swap: [string, string] = [victim.email, `hard.ghost@${CAMPUS_DOMAIN}`];
    for (let i = 0; i < limit; i++) {
      const r = await replay(requestAction, { forwardedFor: `203.0.113.${50 + i}`, swap });
      assert.ok(r.text.includes("no account with this email yet"));
    }
    assert.ok((await replay(requestAction, { forwardedFor: "203.0.113.99", swap })).text.includes("Too many sign-in attempts"));

    // Other accounts can still log in.
    const fine = await makeStudent("unaffected");
    const p2 = await newPage();
    await login(p2, fine);
    assert.equal(new URL(p2.url()).pathname, "/");
  });

  test("a code allows 5 wrong tries, then even the right code is refused", async () => {
    const s = await makeStudent("guesser");
    const page = await newPage();
    await go(page, "/login");
    await page.fill("#email", s.email);
    await page.click('form button[type="submit"]');
    await page.getByLabel("Digit 1 of 6").waitFor();
    const real = app.mock.latestCode(s.email);
    const wrong = real === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) {
      await page.getByLabel("Digit 1 of 6").click();
      await page.keyboard.type(wrong, { delay: 10 });
      await page.getByText(`That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`).waitFor();
    }
    await page.getByLabel("Digit 1 of 6").click();
    await page.keyboard.type(wrong, { delay: 10 });
    await page.getByText("Too many incorrect tries (5)").waitFor();
    await page.getByLabel("Digit 1 of 6").click();
    await page.keyboard.type(real, { delay: 10 });
    await page.getByText("Too many incorrect tries (5)").waitFor();
    assert.equal(new URL(page.url()).pathname, "/login");
    assert.equal(await db.session.count({ where: { userId: s.id } }), 0, "not signed in");
  });

  test("a successful login clears the account's request count", async () => {
    const s = await makeStudent("forgetful");
    const page = await newPage();
    const actions = captureActions(page);
    await go(page, "/login");
    await page.fill("#email", s.email);
    await page.click('form button[type="submit"]');
    await page.getByLabel("Digit 1 of 6").waitFor();
    for (let i = 0; i < RULES["login:account"].limit - 2; i++) await replay(actions.at(-1)!);
    const key = `login:account:${createHash("sha256").update(s.email).digest("base64url").slice(0, 22)}`;
    assert.equal((await db.rateLimit.findUniqueOrThrow({ where: { key } })).count, RULES["login:account"].limit - 1);
    await login(page, s);
    assert.equal(await db.rateLimit.count({ where: { key } }), 0, "counter was reset");
  });

  test("logins are limited per client IP across many accounts", async () => {
    const page = await newPage();
    const actions = captureActions(page);
    await go(page, "/login");
    await page.fill("#email", `hard.sweep0000@${CAMPUS_DOMAIN}`);
    await page.click('form button[type="submit"]');
    await page.getByText("There's no account with this email yet.").waitFor();
    const loginAction = actions.at(-1)!;

    const { limit } = RULES["login:ip"];
    const send = (i: number) =>
      replay(loginAction, { forwardedFor: "203.0.113.77", swap: ["sweep0000", `sweep${String(i).padStart(4, "0")}`] });
    // The browser's attempt above came from the local address, not this one.
    for (let start = 0; start < limit; start += 10) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(10, limit - start) }, (_, k) => send(start + k)),
      );
      for (const r of batch) assert.ok(r.text.includes("no account with this email yet"));
    }
    assert.ok((await send(9999)).text.includes("Too many sign-in attempts"));
  });

  test("code requests and code checks count against per-IP limits too", async () => {
    // Cheap check that both verification actions are wired to the limiter.
    await db.$executeRawUnsafe(`DELETE FROM "RateLimit" WHERE "key" LIKE 'otp-%'`);
    const s = await makeStudent("otpuser", { verified: false });
    const page = await newPage();
    await addSessionFor(db, page.context(), B, s.id); // a session from before login codes
    await go(page, "/verify-email");
    await page.getByRole("button", { name: "Send verification code" }).click();
    await page.getByText("We've sent a new code").waitFor();
    await page.getByLabel("Digit 1 of 6").click();
    await page.keyboard.type("000000", { delay: 20 });
    await page.getByText(/isn't right|expired/).waitFor();
    const keys = (await db.rateLimit.findMany({ where: { key: { startsWith: "otp-" } } })).map((r) => r.key.split(":").slice(0, 2).join(":"));
    assert.ok(keys.includes("otp-send:ip"));
    assert.ok(keys.includes("otp-verify:ip"));
  });
});

// ---------------------------------------------------------------------------

describe("bug fixes", () => {
  let seller: Student;
  let buyer: Student;
  before(async () => {
    seller = await makeStudent("sellerb", { phone: "+919876500000" });
    buyer = await makeStudent("buyerb");
  });

  test("signed-in students are sent away from /login and /signup", async () => {
    const page = await newPage();
    await login(page, buyer);
    for (const p of ["/login", "/signup"]) {
      await go(page, p);
      assert.equal(new URL(page.url()).pathname, "/", p);
    }
    await go(page, "/login?next=/my-listings");
    assert.equal(new URL(page.url()).pathname, "/my-listings");
    await go(page, "/login?next=//evil.example/x");
    assert.equal(new URL(page.url()).origin, B);
  });

  test("unverified signed-in students on /login go to verification", async () => {
    const s = await makeStudent("unverified-login", { verified: false });
    const page = await newPage();
    await addSessionFor(db, page.context(), B, s.id); // a session from before login codes
    await go(page, "/signup");
    assert.equal(new URL(page.url()).pathname, "/verify-email");
  });

  test("a duplicate email gets a clear message", async () => {
    const page = await newPage();
    await go(page, "/signup");
    await page.fill("#name", "Copy Cat");
    await page.fill("#email", buyer.email.toUpperCase());
    await page.click('form button[type="submit"]');
    await page.getByText("An account with this email already exists. Log in instead.").waitFor();
    assert.equal(await page.inputValue("#name"), "Copy Cat", "form keeps what was typed");
  });

  test("sign-up stores the phone in one format and the WhatsApp link uses it", async () => {
    const page = await newPage();
    await go(page, "/signup");
    await page.fill("#name", "Phone Person");
    await page.fill("#email", `hard.phone@${CAMPUS_DOMAIN}`);
    await page.fill("#phone", "098765 43211");
    await page.click('form button[type="submit"]');
    await page.getByLabel("Digit 1 of 6").waitFor();
    const row = await db.user.findUniqueOrThrow({ where: { email: `hard.phone@${CAMPUS_DOMAIN}` } });
    assert.equal(row.phone, "+919876543211");

    const p2 = await newPage();
    await go(p2, "/signup");
    await p2.fill("#name", "Bad Phone");
    await p2.fill("#email", `hard.badphone@${CAMPUS_DOMAIN}`);
    await p2.fill("#phone", "12345");
    await p2.click('form button[type="submit"]');
    await p2.getByText("Enter a 10-digit mobile number").waitFor();

    const listing = await listingFor(seller.id, "Phone link check");
    const b = await newPage();
    await login(b, buyer);
    await go(b, `/listings/${listing.id}`);
    const href = await b.getByRole("link", { name: "WhatsApp" }).getAttribute("href");
    assert.ok(href?.startsWith("https://wa.me/919876500000?text="));
  });

  test("code emails keep the code out of the subject", () => {
    const signupMail = app.mock.sentTo(`hard.phone@${CAMPUS_DOMAIN}`).at(-1)!;
    assert.equal(signupMail.subject, "Verify your Campus Marketplace email");
    const loginMail = app.mock.sentTo(buyer.email).at(-1)!;
    assert.equal(loginMail.subject, "Your Campus Marketplace sign-in code");
    for (const m of [signupMail, loginMail]) {
      assert.ok(!/\d{6}/.test(m.subject));
      assert.ok(/\b\d{6}\b/.test(m.text), "the code is in the body");
    }
  });

  test("a sold listing hides the seller's contact details", async () => {
    const listing = await listingFor(seller.id, "Already sold calculator", { status: "SOLD" });
    const page = await newPage();
    await login(page, buyer);
    await go(page, `/listings/${listing.id}`);
    await page.getByText("This item has been sold").waitFor();
    assert.equal(await page.getByRole("link", { name: "WhatsApp" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Email" }).count(), 0);
    const cookie = await sessionCookie(page);
    for (const rsc of [false, true]) {
      const body = await (
        await fetch(`${B}/listings/${listing.id}`, { headers: { cookie: `session=${cookie}`, ...(rsc ? { rsc: "1" } : {}) } })
      ).text();
      assert.ok(!body.includes(seller.email) && !body.includes("9876500000"), `rsc=${rsc}`);
    }
  });

  test("search treats % and _ literally", async () => {
    await listingFor(seller.id, "100% cotton lab coat");
    await listingFor(seller.id, "1000 rupee notebook bundle");
    const page = await newPage();
    await go(page, "/?q=" + encodeURIComponent("100%"));
    assert.equal(await page.getByText("100% cotton lab coat").count(), 1);
    assert.equal(await page.getByText("1000 rupee notebook bundle").count(), 0);
    await go(page, "/?q=" + encodeURIComponent("_"));
    await page.getByText("Nothing matches that yet").waitFor();
  });

  test("an action from a stale tab shows a friendly message", async () => {
    const listing = await listingFor(seller.id, "Stale tab listing");
    const page = await newPage();
    await login(page, seller);
    await go(page, `/listings/${listing.id}`);
    await db.listing.delete({ where: { id: listing.id } }); // deleted in another tab
    await page.getByRole("button", { name: /^Mark as sold/ }).click();
    await page.getByRole("alert").filter({ hasText: "This listing no longer exists" }).waitFor();

    const second = await listingFor(seller.id, "Stale my-listings row");
    await go(page, "/my-listings");
    await db.listing.delete({ where: { id: second.id } });
    await page.getByRole("button", { name: "Mark as sold: Stale my-listings row" }).click();
    await page.getByRole("alert").filter({ hasText: "This listing no longer exists" }).waitFor();
  });

  test("an empty price is rejected, not saved as free", async () => {
    const page = await newPage();
    await login(page, seller);
    await go(page, "/sell");
    await page.fill("#title", "No price given");
    await page.selectOption("#category", "BOOKS");
    await page.selectOption("#condition", "GOOD");
    await page.fill("#description", "Testing that an empty price is not stored as zero.");
    await page.evaluate(() => document.querySelector<HTMLInputElement>("#price")!.removeAttribute("required"));
    await page.click('form button[type="submit"]');
    await page.getByText("Enter a price, or 0 if it's free").waitFor();
    assert.equal(await page.getAttribute("#price", "aria-invalid"), "true");
    assert.equal(await db.listing.count({ where: { title: "No price given" } }), 0);
  });

  test("photo previews survive a validation error and match what is uploaded", async () => {
    const page = await newPage();
    await login(page, seller);
    await go(page, "/sell");
    const dir = fs.mkdtempSync(path.join(app.uploadDir, "picks-"));
    const files = ["one.png", "two.png"].map((n) => {
      const f = path.join(dir, n);
      fs.writeFileSync(f, PNG);
      return f;
    });
    await page.setInputFiles('input[type="file"]:not([name])', files);
    await page.getByRole("button", { name: "Remove two.png" }).waitFor();
    const three = path.join(dir, "three.png");
    fs.writeFileSync(three, Buffer.concat([PNG, Buffer.from([0])]));
    await page.setInputFiles('input[type="file"]:not([name])', [three]);
    await page.getByRole("button", { name: "Remove two.png" }).click();

    const attached = () =>
      page.evaluate(() =>
        Array.from(document.querySelector<HTMLInputElement>('input[name="images"]')!.files!).map((f) => f.name),
      );
    assert.deepEqual(await attached(), ["one.png", "three.png"]);

    // Submit with a missing title: the server rejects it, the photos stay.
    await page.fill("#price", "300");
    await page.selectOption("#category", "BOOKS");
    await page.selectOption("#condition", "GOOD");
    await page.fill("#description", "Checking that photos are kept after errors.");
    await page.evaluate(() => document.querySelector<HTMLInputElement>("#title")!.removeAttribute("required"));
    await page.click('form button[type="submit"]');
    await page.getByText("Please fix the highlighted fields below.").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Remove / }).count(), 2);
    assert.deepEqual(await attached(), ["one.png", "three.png"]);

    await page.fill("#title", "Photos kept after error");
    await page.click('form button[type="submit"]');
    await page.waitForURL(/\/listings\/[a-z0-9]+$/);
    const created = await db.listing.findFirstOrThrow({ where: { title: "Photos kept after error" } });
    assert.equal(created.images.length, 2);
    const sizes = created.images.map((f) => fs.statSync(path.join(app.uploadDir, f)).size).sort();
    assert.deepEqual(sizes, [PNG.length, PNG.length + 1]);
  });
});

// ---------------------------------------------------------------------------

describe("responsive layout and accessibility", () => {
  const WIDTHS = [320, 375, 768, 1024, 1280];
  let s: Student;
  let listingId: string;
  before(async () => {
    s = await makeStudent("layout", { phone: "9876511111" });
    const other = await makeStudent("layoutseller");
    listingId = (await listingFor(other.id, "An unusually long listing title that keeps going to test wrapping on narrow phones")).id;
    await listingFor(s.id, "My own listing for layout");
  });

  async function overflow(page: Page) {
    return page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const wide = Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .filter((el) => {
          // Horizontal scrollers (the category bar) may hold wider content.
          for (let p = el.parentElement; p; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX;
            if (ox === "auto" || ox === "scroll" || ox === "hidden") return false;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > w + 1 || r.left < -1);
        })
        .map((el) => `${el.tagName.toLowerCase()}.${el.className}`.slice(0, 80));
      return { scroll: document.documentElement.scrollWidth - w, wide: wide.slice(0, 5) };
    });
  }

  test("no page scrolls sideways at 320, 375, 768, 1024 or 1280 px", async () => {
    const pages = ["/", "/?category=BOOKS", "/?q=zzzz-nothing", `/listings/${listingId}`, "/login", "/signup", "/no-such-page"];
    const signedIn = ["/", `/listings/${listingId}`, "/sell", "/my-listings"];
    for (const width of WIDTHS) {
      const anon = await newPage(width, 800);
      for (const p of pages) {
        await go(anon, p);
        const o = await overflow(anon);
        assert.equal(o.scroll, 0, `${width}px ${p} scrolls sideways: ${o.wide.join(", ")}`);
        assert.deepEqual(o.wide, [], `${width}px ${p}`);
        if (SHOTS && (width === 320 || width === 1280)) {
          await anon.screenshot({ path: path.join(SHOTS, `${width}-anon${p.replace(/[^a-z0-9]+/gi, "_")}.png`), fullPage: true });
        }
      }
      const user = await newPage(width, 800);
      await login(user, s);
      for (const p of signedIn) {
        await go(user, p);
        const o = await overflow(user);
        assert.equal(o.scroll, 0, `${width}px signed-in ${p}: ${o.wide.join(", ")}`);
        if (SHOTS && (width === 320 || width === 1280)) {
          await user.screenshot({ path: path.join(SHOTS, `${width}-user${p.replace(/[^a-z0-9]+/gi, "_")}.png`), fullPage: true });
        }
      }
      // The brand, Sell button and account menu are all reachable at every width.
      await go(user, "/");
      for (const name of [/Campus/, /Sell/]) assert.ok(await user.getByRole("link", { name }).first().isVisible(), `${width}px ${name}`);
      assert.ok(await user.getByRole("button", { name: /^Account menu for / }).isVisible());
      await openMenu(user);
      const box = await user.getByRole("button", { name: "Log out of all devices" }).boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, `${width}px menu fits on screen`);
      await anon.context().close();
      await user.context().close();
    }
  });

  test("tap targets in the header are at least 32px tall on a phone", async () => {
    const page = await newPage(375, 800);
    await login(page, s);
    for (const loc of [page.getByRole("link", { name: /Sell/ }).first(), page.getByRole("button", { name: /^Account menu for / })]) {
      const box = await loc.boundingBox();
      assert.ok(box && box.height >= 32, `height ${box?.height}`);
    }
  });

  test("the keyboard reaches the search, categories and account menu, with a visible focus ring", async () => {
    const page = await newPage();
    await login(page, s);
    await go(page, "/");
    const seen: { label: string; outline: string }[] = [];
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      seen.push(
        await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          // Tabbing past the last element returns focus to the page itself.
          if (el === document.body) return { label: "(page)", outline: "page" };
          const cs = getComputedStyle(el);
          return {
            label: (el.getAttribute("aria-label") ?? el.textContent ?? el.getAttribute("placeholder") ?? "").trim().slice(0, 40),
            outline: cs.outlineStyle === "none" || cs.outlineWidth === "0px" ? "none" : cs.outlineStyle,
          };
        }),
      );
    }
    assert.ok(seen.every((f) => f.outline !== "none"), `focus ring missing on: ${seen.filter((f) => f.outline === "none").map((f) => f.label).join(" | ")}`);
    assert.ok(seen.some((f) => /Account menu/.test(f.label)));
    assert.ok(seen.some((f) => /Books/.test(f.label)));
  });

  test("the account menu opens with the keyboard and closes with Escape", async () => {
    const page = await newPage();
    await login(page, s);
    await go(page, "/");
    const button = page.getByRole("button", { name: /^Account menu for / });
    await button.focus();
    await page.keyboard.press("Enter");
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    await page.getByRole("link", { name: "My listings" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    assert.equal(await page.getByRole("link", { name: "My listings" }).count(), 0);
    assert.ok(await button.evaluate((el) => el === document.activeElement), "focus returns to the button");
  });

  test("every form field has an accessible name", async () => {
    const page = await newPage();
    await login(page, s);
    for (const p of ["/", "/sell", `/listings/${listingId}`]) {
      await go(page, p);
      const unnamed = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("input:not([type=hidden]):not([aria-hidden=true]), select, textarea, button"))
          .filter((el) => {
            const named =
              el.getAttribute("aria-label") ||
              el.getAttribute("aria-labelledby") ||
              (el as HTMLInputElement).labels?.length ||
              (el.tagName === "BUTTON" && el.textContent?.trim());
            return !named;
          })
          .map((el) => el.outerHTML.slice(0, 100)),
      );
      assert.deepEqual(unnamed, [], p);
    }
  });
});
