// Contact details on listings, checked in a real browser against the production
// build and the test database: what the seller can enter, and who can see what.
import { CAMPUS_DOMAIN, TEST_DATABASE_URL, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PrismaClient } from "@/generated/prisma/client";
import { startApp } from "../helpers/app-server";
import { addSessionFor, loginWithCode } from "../helpers/browser-auth";

assertTestDatabase();

const PORT = Number(process.env.E2E_PORT_CONTACT ?? 3317);
const B = `http://localhost:${PORT}`;
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });

const SELLER_EMAIL = `contact.seller@${CAMPUS_DOMAIN}`;
const BUYER_EMAIL = `contact.buyer@${CAMPUS_DOMAIN}`;
const PHONE_TYPED = "98765 01234";
const PHONE_STORED = "+919876501234";

let app: Awaited<ReturnType<typeof startApp>>;
let browser: Browser;
let sellerCtx: BrowserContext;
let buyerCtx: BrowserContext;
let anonCtx: BrowserContext;
let sellerPage: Page;
let buyerPage: Page;
let anonPage: Page;
let sellerId = "";

const CHOICE = (name: string, value: string) => `label:has(input[name="${name}"][value="${value}"])`;

async function openSellForm(page: Page) {
  await page.goto(`${B}/sell`);
  await page.waitForLoadState("networkidle");
}

/** Fills the sell form. `phone` and `email` are left as the form prefilled them when undefined. */
async function fillListing(
  page: Page,
  opts: {
    title: string;
    phone?: string;
    email?: string;
    other?: { kind: string; handle: string }[];
    preferred: string;
    visibility: string;
  },
) {
  await openSellForm(page);
  await page.fill("#title", opts.title);
  await page.fill("#price", "1200");
  await page.selectOption("#category", "CYCLES");
  await page.selectOption("#condition", "GOOD");
  await page.fill("#description", "Well kept and serviced last month. Pick-up from Hostel 10.");
  if (opts.phone !== undefined) await page.fill("#phone", opts.phone);
  if (opts.email !== undefined) await page.fill("#email", opts.email);
  for (const other of opts.other ?? []) {
    await page.getByRole("button", { name: "+ Add another contact method" }).click();
    await page.locator('select[name="otherKind"]').last().selectOption(other.kind);
    await page.locator('input[name="otherHandle"]').last().fill(other.handle);
  }
  await page.locator(CHOICE("preferredContact", opts.preferred)).click();
  await page.locator(CHOICE("contactVisibility", opts.visibility)).click();
}

async function submitListing(page: Page) {
  await page.getByRole("button", { name: "Post listing" }).click();
  await page.waitForURL(/\/listings\/[a-z0-9]+$/);
  await page.waitForLoadState("networkidle");
  return page.url().split("/").pop()!;
}

async function listingPage(page: Page, id: string) {
  await page.goto(`${B}/listings/${id}`);
  await page.waitForLoadState("networkidle");
  return page.content();
}

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit", "EmailCode", "Listing" CASCADE`);
  app = await startApp(PORT);
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  sellerCtx = await browser.newContext();
  buyerCtx = await browser.newContext();
  anonCtx = await browser.newContext();
  sellerPage = await sellerCtx.newPage();
  buyerPage = await buyerCtx.newPage();
  anonPage = await anonCtx.newPage();
  await loginWithCode(sellerPage, B, SELLER_EMAIL, app.mock.latestCode, "/sell");
  await loginWithCode(buyerPage, B, BUYER_EMAIL, app.mock.latestCode);
  sellerId = (await db.user.findUniqueOrThrow({ where: { email: SELLER_EMAIL } })).id;
});

after(async () => {
  await browser?.close();
  await app?.stop();
  await db.$disconnect();
});

describe("the sell form", () => {
  test("the Contact details section sits between Description and Photos", async () => {
    await openSellForm(sellerPage);
    const y = async (selector: string) => (await sellerPage.locator(selector).first().boundingBox())!.y;
    const description = await y("#description");
    const contact = await y('legend:has-text("Contact details")');
    const photos = await y('legend:has-text("Photos")');
    assert.ok(description < contact && contact < photos, `order was ${description}, ${contact}, ${photos}`);
  });

  test("the verified BITS email is prefilled, the phone is blank, and private is the default", async () => {
    await openSellForm(sellerPage);
    assert.equal(await sellerPage.inputValue("#email"), SELLER_EMAIL);
    assert.equal(await sellerPage.inputValue("#phone"), "");
    assert.ok(await sellerPage.locator(CHOICE("contactVisibility", "AFTER_ACCEPT") + " input").isChecked());
    assert.ok(await sellerPage.locator(CHOICE("preferredContact", "EMAIL") + " input").isChecked());
  });

  test("an invalid phone number and email are refused, and nothing is saved", async () => {
    await fillListing(sellerPage, {
      title: "Bad contact details",
      phone: "12345",
      email: "not-an-email",
      preferred: "PHONE",
      visibility: "AFTER_ACCEPT",
    });
    // Let the server's checks run, not the browser's own email format check.
    await sellerPage.evaluate(() => ((document.querySelector("form") as HTMLFormElement).noValidate = true));
    await sellerPage.getByRole("button", { name: "Post listing" }).click();
    await sellerPage.getByText("Enter a 10-digit Indian mobile number").waitFor();
    await sellerPage.getByText("Enter a valid email address").waitFor();
    assert.equal(await db.listing.count({ where: { sellerId, title: "Bad contact details" } }), 0);
  });

  test("a listing with only an email is posted, and the email stays private to buyers", async () => {
    await fillListing(sellerPage, { title: "Email only lamp", preferred: "EMAIL", visibility: "AFTER_ACCEPT" });
    const id = await submitListing(sellerPage);
    const row = await db.listing.findUniqueOrThrow({ where: { id } });
    assert.equal(row.contactPhone, null);
    assert.equal(row.contactEmail, SELLER_EMAIL);
    assert.equal(row.contactVisibility, "AFTER_ACCEPT");

    const html = await listingPage(buyerPage, id);
    assert.ok(html.includes("shares contact details after accepting"));
    assert.ok(!html.includes(SELLER_EMAIL), "the seller's email reached a buyer's page");
  });
});

describe("who can see contact details", () => {
  let publicId = "";

  test("several methods are saved and shown to verified students, preferred first", async () => {
    await fillListing(sellerPage, {
      title: "Shared desk lamp",
      phone: PHONE_TYPED,
      other: [
        { kind: "TELEGRAM", handle: "@seller_shop" },
        { kind: "OTHER", handle: "Hostel block C" },
      ],
      preferred: "WHATSAPP",
      visibility: "PUBLIC",
    });
    publicId = await submitListing(sellerPage);

    const row = await db.listing.findUniqueOrThrow({ where: { id: publicId } });
    assert.equal(row.contactPhone, PHONE_STORED);
    assert.equal(row.preferredContact, "WHATSAPP");
    assert.deepEqual(row.contactOther, [
      { kind: "TELEGRAM", handle: "seller_shop" },
      { kind: "OTHER", handle: "Hostel block C" },
    ]);

    await buyerPage.goto(`${B}/listings/${publicId}`);
    await buyerPage.waitForLoadState("networkidle");
    const whatsapp = buyerPage.locator('a[href^="https://wa.me/919876501234"]');
    assert.equal(await whatsapp.count(), 1);
    assert.equal(await buyerPage.locator('a[href="https://t.me/seller_shop"]').count(), 1);
    // Free text is shown as text, never as a link.
    assert.equal(await buyerPage.locator("a", { hasText: "Hostel block C" }).count(), 0);
    assert.ok((await buyerPage.locator("li").first().textContent())!.includes("(preferred)"));
    assert.ok((await buyerPage.locator("li").first().textContent())!.includes("WhatsApp"));
  });

  test("public details are hidden from anonymous visitors", async () => {
    const html = await listingPage(anonPage, publicId);
    assert.ok(html.includes("Log in to contact"));
    assert.ok(!html.includes("98765") && !html.includes("919876501234"), "phone reached an anonymous visitor");
    assert.ok(!html.includes("seller_shop"), "Telegram handle reached an anonymous visitor");
  });

  test("a signed-in student who has not verified their email sees a prompt, not the details", async () => {
    const user = await db.user.create({
      data: { email: `contact.unverified@${CAMPUS_DOMAIN}`, name: "Unverified Student", emailVerified: false },
    });
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await addSessionFor(db, ctx, B, user.id);
    const html = await listingPage(page, publicId);
    assert.ok(html.includes("Verify your campus email"));
    assert.ok(!html.includes("919876501234"), "phone reached an unverified student");
    await ctx.close();
  });

  test("chat-only details never reach a buyer", async () => {
    await fillListing(sellerPage, {
      title: "Private textbook bundle",
      phone: PHONE_TYPED,
      email: SELLER_EMAIL,
      preferred: "PHONE",
      visibility: "CHAT_ONLY",
    });
    const id = await submitListing(sellerPage);
    const html = await listingPage(buyerPage, id);
    assert.ok(html.includes("keeps their contact details private"));
    assert.ok(!html.includes("919876501234") && !html.includes("98765"), "phone reached a buyer");
    assert.ok(!html.includes(SELLER_EMAIL), "email reached a buyer");
  });
});

describe("editing contact details", () => {
  test("the edit form shows what was saved, and changing it takes effect", async () => {
    const row = await db.listing.findFirstOrThrow({ where: { title: "Private textbook bundle" } });
    await sellerPage.goto(`${B}/listings/${row.id}/edit`);
    await sellerPage.waitForLoadState("networkidle");
    assert.equal(await sellerPage.inputValue("#phone"), PHONE_STORED);
    assert.ok(await sellerPage.locator(CHOICE("contactVisibility", "CHAT_ONLY") + " input").isChecked());

    await sellerPage.locator(CHOICE("contactVisibility", "PUBLIC") + " input").check({ force: true });
    await sellerPage.getByRole("button", { name: "Save changes" }).click();
    await sellerPage.waitForURL(`${B}/listings/${row.id}`);

    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: row.id } })).contactVisibility, "PUBLIC");
    await buyerPage.goto(`${B}/listings/${row.id}`);
    await buyerPage.waitForLoadState("networkidle");
    assert.equal(await buyerPage.locator(`a[href="tel:${PHONE_STORED}"]`).count(), 1);
  });
});

describe("listings from before contact details existed", () => {
  test("they load, and show no contact details", async () => {
    const seller = await db.user.findUniqueOrThrow({ where: { email: SELLER_EMAIL } });
    const old = await db.listing.create({
      data: {
        title: "Old textbook from last year",
        description: "Physics volume one, lightly used.",
        price: 150,
        category: "BOOKS",
        condition: "FAIR",
        images: [],
        sellerId: seller.id,
      },
    });
    const html = await listingPage(buyerPage, old.id);
    assert.ok(html.includes("Old textbook from last year"));
    assert.ok(html.includes("shares contact details after accepting"));
    assert.ok(!html.includes(SELLER_EMAIL));
  });
});
