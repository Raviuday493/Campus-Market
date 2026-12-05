import { CAMPUS_DOMAIN, TEST_DATABASE_URL, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PrismaClient } from "@/generated/prisma/client";
import { startApp } from "../helpers/app-server";
import { addSessionFor, loginWithCode, typeCode } from "../helpers/browser-auth";

assertTestDatabase();

const PORT = Number(process.env.E2E_PORT ?? 3311);
const B = `http://localhost:${PORT}`;
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let app: Awaited<ReturnType<typeof startApp>>;
let mock: Awaited<ReturnType<typeof startApp>>["mock"];
let uploadDir: string;
let browser: Browser;

type Student = { name: string; email: string; phone?: string };
const student = (key: string, phone?: string): Student => ({
  name: `${key[0].toUpperCase()}${key.slice(1)} Student`,
  email: `e2e.${key}@${CAMPUS_DOMAIN}`,
  phone,
});
const seller = student("seller", "9876543210");
const buyer = student("buyer");
const pending = student("pending");
const other = student("other");
const legacy = student("legacy", "9123456780");
const oldTimer = student("oldtimer");

const sessions: Record<string, { ctx: BrowserContext; page: Page }> = {};

// ---------------------------------------------------------------- helpers

async function open(key: string) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  sessions[key] = { ctx, page };
  return page;
}

async function go(page: Page, pathname: string) {
  await page.goto(B + pathname);
  await page.waitForLoadState("networkidle");
}

async function sessionCookie(key: string) {
  const c = (await sessions[key].ctx.cookies()).find((c) => c.name === "session");
  assert.ok(c, `${key} has a session`);
  return c.value;
}

/** Fills in the sign-up form; it then shows the code boxes. */
async function signup(page: Page, s: Student) {
  await go(page, "/signup");
  await page.fill("#name", s.name);
  await page.fill("#email", s.email);
  if (s.phone) await page.fill("#phone", s.phone);
  await page.click('form button[type="submit"]');
  await page.getByLabel("Digit 1 of 6").waitFor();
}

const login = (page: Page, s: Student, next = "") => loginWithCode(page, B, s.email, mock.latestCode, next);

/** A browser holding a session for `s` from before login codes, verified or not. */
async function openWithSession(key: string, s: Student) {
  const page = await open(key);
  await addSessionFor(db, sessions[key].ctx, B, (await userRow(s.email)).id);
  return page;
}

/** Logs out through the account menu in the header. */
async function logout(page: Page) {
  await page.getByRole("button", { name: /^Account menu for / }).click();
  await page.getByRole("button", { name: "Log out", exact: true }).click();
  await page.getByRole("link", { name: "Log in" }).waitFor();
}

const userRow = (email: string) => db.user.findUniqueOrThrow({ where: { email } });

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

/** Sends a captured Server Action request again, as a different (or no) user. */
function replay(action: CapturedAction, cookie?: string) {
  return fetch(action.url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "next-action": action.id,
      "content-type": action.contentType,
      accept: "text/x-component",
      origin: B,
      ...(cookie ? { cookie: `session=${cookie}` } : {}),
    },
    body: new Uint8Array(action.body),
  });
}

async function fetchAs(pathname: string, cookie?: string, rsc = false) {
  const res = await fetch(B + pathname, {
    headers: { ...(cookie ? { cookie: `session=${cookie}` } : {}), ...(rsc ? { rsc: "1" } : {}) },
  });
  return res.text();
}

// ---------------------------------------------------------------- lifecycle

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
  app = await startApp(PORT);
  mock = app.mock;
  uploadDir = app.uploadDir;

  // An account and listing that existed before email verification shipped:
  // the migration leaves such accounts unverified.
  const image = `${randomUUID()}.png`;
  fs.writeFileSync(path.join(uploadDir, image), PNG);
  await db.user.create({
    data: {
      name: legacy.name,
      email: legacy.email,
      phone: legacy.phone,
      passwordHash: "$2b$04$legacy.password.hash.from.before.codes.xxxxxxxxxxxx",
      listings: {
        create: {
          title: "Legacy cycle from before verification",
          description: "Listed before the verification feature existed.",
          price: 1500,
          category: "CYCLES",
          condition: "GOOD",
          images: [image],
        },
      },
    },
  });

  await db.user.create({ data: { name: oldTimer.name, email: oldTimer.email, passwordHash: "$2b$04$old" } });

  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
});

after(async () => {
  await browser?.close();
  await app?.stop();
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode" CASCADE`);
  await db.$disconnect();
});

// ---------------------------------------------------------------- tests

describe("sign-up and verification", () => {
  test("1-3. sign-up asks for no password, creates an unverified account and emails a code", async () => {
    const page = await open("seller");
    await go(page, "/signup");
    assert.equal(await page.locator('input[type="password"]').count(), 0, "no password field");
    await signup(page, seller);

    const user = await userRow(seller.email);
    assert.equal(user.emailVerified, false);
    assert.equal(user.passwordHash, null);
    assert.ok(!(await sessions.seller.ctx.cookies()).some((c) => c.name === "session"), "not signed in until the code is entered");
    assert.equal(await db.emailVerification.count({ where: { userId: user.id } }), 1);
    assert.equal(mock.sentTo(seller.email).length, 1);

    await page.getByText("We sent a 6-digit code to").waitFor();
    const body = await page.textContent("main");
    assert.ok(body!.includes("e•••r@"), "masked email shown");
    assert.ok(!body!.includes(seller.email), "full email not shown");
    const resend = page.getByRole("button", { name: /Resend code in/ });
    assert.ok(await resend.isDisabled(), "resend locked during cooldown");
  });

  test("5. a wrong code shows an error and clears the boxes", async () => {
    const { page } = sessions.seller;
    const code = mock.latestCode(seller.email);
    await typeCode(page, code === "000000" ? "111111" : "000000");
    await page.getByText("That code isn't right. 4 tries left.").waitFor();
    assert.equal(await page.getByLabel("Digit 1 of 6").inputValue(), "");
    assert.equal((await userRow(seller.email)).emailVerified, false);
  });

  test("4. the right code verifies the account and opens the marketplace", async () => {
    const { page } = sessions.seller;
    await typeCode(page, mock.latestCode(seller.email));
    await page.waitForURL(`${B}/`);
    await page.waitForLoadState("networkidle");
    assert.equal(await page.getByRole("link", { name: /Verify/ }).count(), 0);
    const user = await userRow(seller.email);
    assert.equal(user.emailVerified, true);
    assert.equal(await db.emailVerification.count({ where: { userId: user.id } }), 0);
  });

  test("pasting the whole code verifies in one step", async () => {
    const page = await open("buyer");
    await signup(page, buyer);
    const code = mock.latestCode(buyer.email);
    await page.getByLabel("Digit 1 of 6").focus();
    await page.evaluate((code) => {
      const data = new DataTransfer();
      data.setData("text", `Your code: ${code}`);
      document.activeElement!.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, code);
    await page.waitForURL(`${B}/`);
    assert.equal((await userRow(buyer.email)).emailVerified, true);
  });

  test("10. resend (after the cooldown) sends a new code; the old one stops working", async () => {
    const page = await open("pending");
    await page.clock.install(); // so the 60-second countdown can be skipped
    await signup(page, pending);
    const oldCode = mock.latestCode(pending.email);
    const user = await userRow(pending.email);
    await db.$executeRaw`UPDATE "EmailVerification" SET "lastSentAt" = "lastSentAt" - interval '61 seconds' WHERE "userId" = ${user.id}`;
    await page.clock.fastForward(61_000);

    await page.getByRole("button", { name: "Resend code", exact: true }).click();
    await page.getByText("We've sent a new code. Older codes no longer work.").waitFor();
    assert.ok(await page.getByRole("button", { name: /Resend code in (59|60)s/ }).isDisabled());
    assert.equal(mock.sentTo(pending.email).length, 2);

    const newCode = mock.latestCode(pending.email);
    if (newCode !== oldCode) {
      await typeCode(page, oldCode);
      await page.getByText(/That code isn't right/).waitFor();
    }
    assert.equal((await userRow(pending.email)).emailVerified, false);
  });

  test("logging in asks only for the BITS email, then a code", async () => {
    const page = await open("probe");
    await go(page, "/login");
    assert.equal(await page.locator('input[type="password"]').count(), 0, "no password field");

    await page.fill("#email", "someone@gmail.com");
    await page.click('form button[type="submit"]');
    await page.getByText(`Use your BITS email (…@${CAMPUS_DOMAIN})`).waitFor();

    await page.fill("#email", `nobody.here@${CAMPUS_DOMAIN}`);
    await page.click('form button[type="submit"]');
    await page.getByText("There's no account with this email yet.").waitFor();
    assert.equal(await page.getByRole("link", { name: "Create an account" }).count(), 2);

    // "Use a different email" goes back to the first step.
    await page.fill("#email", seller.email);
    await page.click('form button[type="submit"]');
    await page.getByLabel("Digit 1 of 6").waitFor();
    assert.equal(mock.history.at(-1)!.subject, "Your Campus Marketplace sign-in code");
    await page.getByRole("button", { name: "Use a different email" }).click();
    await page.locator("#email").waitFor();
    await sessions.probe.ctx.close();
  });

  test("one student can't verify with a code sent to someone else", async () => {
    const page = await open("other");
    await signup(page, other);
    // `pending` is still unverified and holds a live code.
    const pendingCode = mock.latestCode(pending.email);
    const otherCode = mock.latestCode(other.email);
    if (pendingCode !== otherCode) {
      await typeCode(page, pendingCode);
      await page.getByText(/That code isn't right/).waitFor();
    }
    assert.equal((await userRow(other.email)).emailVerified, false);
    assert.equal((await userRow(pending.email)).emailVerified, false);
  });
});

describe("authorization", () => {
  let createAction: CapturedAction;
  let updateAction: CapturedAction;
  let listingId: string;

  test("17. a verified student can create and edit a listing", async () => {
    const { page } = sessions.seller;
    const actions = captureActions(page);
    await go(page, "/sell");
    await page.fill("#title", "Verified seller's HC Verma");
    await page.fill("#price", "250");
    await page.selectOption("#category", "BOOKS");
    await page.selectOption("#condition", "GOOD");
    await page.fill("#description", "Clean copy, no markings at all.");
    // Submitted without a photo so the request body can be captured for replay.
    await page.click('form button[type="submit"]');
    await page.waitForURL(/\/listings\/[a-z0-9]+$/);
    listingId = page.url().split("/").pop()!;
    createAction = actions.at(-1)!;

    await go(page, `/listings/${listingId}/edit`);
    await page.fill("#price", "300");
    await page.click('form button[type="submit"]');
    await page.waitForURL(`${B}/listings/${listingId}`);
    updateAction = actions.at(-1)!;
    assert.ok(createAction && updateAction, "captured both actions");
    assert.notEqual(updateAction.id, createAction.id);

    // And a verified seller can still upload photos.
    const file = path.join(uploadDir, "upload-me.png");
    fs.writeFileSync(file, PNG);
    await go(page, `/listings/${listingId}/edit`);
    await page.setInputFiles('input[type="file"]:not([name])', file);
    await page.getByRole("listitem").getByText("New", { exact: true }).waitFor();
    await page.click('form button[type="submit"]');
    await page.waitForURL(`${B}/listings/${listingId}`);

    const listing = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
    assert.equal(listing.price, 300);
    assert.equal(listing.images.length, 1);
  });

  test("18. a verified student sees the seller's contact details", async () => {
    const { page } = sessions.buyer;
    await go(page, `/listings/${listingId}`);
    const wa = await page.getByRole("link", { name: "WhatsApp" }).getAttribute("href");
    assert.ok(wa?.startsWith("https://wa.me/919876543210"));
    const mail = await page.getByRole("link", { name: "Email" }).getAttribute("href");
    assert.ok(mail?.startsWith(`mailto:${seller.email}`));
  });

  test("12. an unverified student is sent to verify instead of /sell", async () => {
    // `other` signed up but never entered the code; give them a session from before login codes.
    await sessions.other.ctx.close();
    const page = await openWithSession("other", other);
    await go(page, "/sell");
    assert.equal(new URL(page.url()).pathname, "/verify-email");
    assert.equal(new URL(page.url()).searchParams.get("next"), "/sell");
  });

  test("16. replaying the create-listing action as an unverified student creates nothing", async () => {
    const before = await db.listing.count();
    await replay(createAction, await sessionCookie("other"));
    await replay(createAction); // and with no session at all
    assert.equal(await db.listing.count(), before);
  });

  test("16. verification is re-checked in the database, not trusted from the session", async () => {
    // Same session cookie as when the seller was verified; only the DB flag changes.
    const cookie = await sessionCookie("seller");

    // Control: while verified, the very same replayed requests do work, so the
    // checks below fail because of verification and not a broken replay.
    const countBefore = await db.listing.count();
    await replay(createAction, cookie);
    assert.equal(await db.listing.count(), countBefore + 1, "verified replay creates a listing");
    await db.listing.deleteMany({ where: { id: { not: listingId }, seller: { email: seller.email } } });
    await db.listing.update({ where: { id: listingId }, data: { price: 111 } });
    await replay(updateAction, cookie);
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listingId } })).price, 300, "verified replay edits");

    await db.user.update({ where: { email: seller.email }, data: { emailVerified: false } });
    try {
      const before = await db.listing.count();
      await replay(createAction, cookie);
      assert.equal(await db.listing.count(), before, "create blocked");

      await replay(updateAction, cookie);
      // The captured edit set the price to 300; make sure nothing rewrote it.
      await db.listing.update({ where: { id: listingId }, data: { price: 111 } });
      await replay(updateAction, cookie);
      assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listingId } })).price, 111, "edit blocked");

      // 13. and the edit page sends them to verify.
      const { page } = sessions.seller;
      await go(page, `/listings/${listingId}/edit`);
      assert.equal(new URL(page.url()).pathname, "/verify-email");
    } finally {
      await db.user.update({ where: { email: seller.email }, data: { emailVerified: true } });
    }
  });

  test("14-15. unverified students and visitors never receive seller email or phone", async () => {
    const { page } = sessions.other;
    await go(page, `/listings/${listingId}`);
    await page.getByText("Verify your campus email to see the seller's contact details.").waitFor();
    assert.equal(await page.getByRole("link", { name: "WhatsApp" }).count(), 0);

    const otherCookie = await sessionCookie("other");
    for (const [who, cookie] of [["unverified", otherCookie], ["anonymous", undefined]] as const) {
      for (const rsc of [false, true]) {
        const body = await fetchAs(`/listings/${listingId}`, cookie, rsc);
        assert.ok(body.includes("Verified seller"), `${who} still sees the listing`);
        assert.ok(!body.includes(seller.email), `${who} ${rsc ? "RSC" : "HTML"} has no email`);
        assert.ok(!body.includes("9876543210"), `${who} ${rsc ? "RSC" : "HTML"} has no phone`);
      }
    }
  });

  test("24. ownership still applies to verified students", async () => {
    const { page } = sessions.buyer;
    await go(page, `/listings/${listingId}/edit`);
    assert.ok((await page.textContent("body"))!.includes("couldn't find that"));
    await db.listing.update({ where: { id: listingId }, data: { price: 222 } });
    await replay(updateAction, await sessionCookie("buyer"));
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listingId } })).price, 222);
  });
});

describe("existing accounts and everyday use", () => {
  test("19-21. a pre-existing account's session, listing and photo are intact", async () => {
    const page = await openWithSession("legacy", legacy);
    await go(page, "/sell");
    assert.equal(new URL(page.url()).pathname, "/verify-email");
    await page.getByText("isn't verified yet").waitFor();
    assert.equal(mock.sentTo(legacy.email).length, 0, "no code until they ask");

    const listing = await db.listing.findFirstOrThrow({ where: { seller: { email: legacy.email } } });
    assert.equal(listing.title, "Legacy cycle from before verification");
    const img = await fetch(`${B}/uploads/${listing.images[0]}`);
    assert.equal(img.status, 200);
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
  });

  test("an unverified owner can still mark their own listing sold", async () => {
    const { page } = sessions.legacy;
    const listing = await db.listing.findFirstOrThrow({ where: { seller: { email: legacy.email } } });
    await go(page, `/listings/${listing.id}`);
    await page.getByRole("button", { name: "Mark as sold" }).click();
    await page.getByRole("button", { name: "Mark as available" }).waitFor();
    await page.getByRole("button", { name: "Mark as available" }).click();
    await page.getByRole("button", { name: "Mark as sold" }).waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listing.id } })).status, "ACTIVE");
  });

  test("an unverified student can browse, search, filter and open listings", async () => {
    const { page } = sessions.legacy;
    await go(page, "/?q=verma");
    assert.equal(await page.getByText("Verified seller's HC Verma").count(), 1);
    await go(page, "/?category=CYCLES");
    assert.equal(await page.getByText("Legacy cycle from before verification").count(), 1);
    await page.getByText("Legacy cycle from before verification").click();
    await page.waitForURL(/\/listings\//);
  });

  test("the existing account can request a code and verify", async () => {
    const { page } = sessions.legacy;
    await go(page, "/verify-email?next=/sell");
    await page.getByRole("button", { name: "Send verification code" }).click();
    await page.getByText("We've sent a new code").waitFor();
    await typeCode(page, mock.latestCode(legacy.email));
    await page.waitForURL(`${B}/sell`);
    assert.equal((await userRow(legacy.email)).emailVerified, true);
  });

  test("22. a verified student browses and searches normally", async () => {
    const { page } = sessions.buyer;
    await go(page, "/");
    assert.ok((await page.locator("main a[href^='/listings/']").count()) >= 2);
    await go(page, "/?q=legacy");
    assert.equal(await page.getByText("Legacy cycle from before verification").count(), 1);
  });

  test("23. logout still works", async () => {
    const { page, ctx } = sessions.buyer;
    await go(page, "/");
    await logout(page);
    assert.ok(!(await ctx.cookies()).some((c) => c.name === "session"));
    await go(page, "/sell");
    assert.equal(new URL(page.url()).pathname, "/login");
  });

  test("a pre-existing password account logs in with just an email code, which also verifies it", async () => {
    const page = await open("oldtimer");
    await login(page, oldTimer, "/my-listings");
    assert.equal(new URL(page.url()).pathname, "/my-listings");
    assert.equal((await userRow(oldTimer.email)).emailVerified, true);
  });

  test("an unverified student who logs in with a code is verified and goes where they were headed", async () => {
    const page = sessions.other.page;
    await go(page, "/");
    await logout(page);
    await login(page, other, "/sell");
    assert.equal(new URL(page.url()).pathname, "/sell");
    assert.equal((await userRow(other.email)).emailVerified, true);
  });

  test("the server never logged a code or the API key", () => {
    const codes = mock.history.map((e) => e.text.match(/\b(\d{6})\b/)![1]);
    assert.ok(codes.length >= 5);
    for (const code of codes) assert.ok(!app.log().includes(code), `server log contains ${code}`);
    assert.ok(!app.log().includes("re_test_key"));
  });
});
