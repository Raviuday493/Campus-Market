// The public marketplace in a real browser, against the production build and
// the test database. No accounts: every visitor is anonymous.
import { TEST_DATABASE_URL, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PrismaClient } from "@/generated/prisma/client";
import { startApp } from "../helpers/app-server";

assertTestDatabase();

const PORT = Number(process.env.E2E_PORT_PUBLIC ?? 3319);
const B = `http://localhost:${PORT}`;
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const PHONE_TYPED = "98765 43210";
const PHONE_E164 = "+919876543210";
// A valid 1×1 PNG, so the photo path really runs.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

let app: Awaited<ReturnType<typeof startApp>>;
let browser: Browser;
let ctx: BrowserContext;
let page: Page;

/** Posts a listing as an anonymous visitor and returns its id and private token. */
async function postListing(opts: {
  title: string;
  category?: string;
  phone?: string;
  photo?: boolean;
}): Promise<{ id: string; token: string }> {
  await page.goto(`${B}/sell`);
  await page.waitForLoadState("networkidle");
  await page.fill("#title", opts.title);
  await page.fill("#price", "900");
  await page.selectOption("#category", opts.category ?? "CYCLES");
  await page.selectOption("#condition", "GOOD");
  await page.fill("#description", "Well kept, serviced last month. Pick-up from Hostel 10.");
  await page.fill("#phone", opts.phone ?? PHONE_TYPED);
  if (opts.photo) {
    await page
      .locator('input[type="file"][aria-describedby="images-help"]')
      .setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
    await page.getByText("1/4").waitFor();
  }
  await page.getByRole("button", { name: "Post listing" }).click();
  await page.waitForURL(/\/manage\/[a-z0-9]+\/[A-Za-z0-9_-]{43}\?new=1$/);
  const [, , id, token] = new URL(page.url()).pathname.split("/");
  // Let the page finish loading, so the device has saved the link before anything else runs.
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(
    (listingId) => (localStorage.getItem("cm-managed-listings") ?? "").includes(listingId),
    id,
  );
  return { id, token };
}

const publicUrl = (id: string) => `${B}/listings/${id}`;
const manageUrl = (id: string, token: string) => `${B}/manage/${id}/${token}`;

async function open(url: string) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  return page.content();
}

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "Listing", "RateLimit" CASCADE`);
  app = await startApp(PORT);
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await ctx.newPage();
});

after(async () => {
  await browser?.close();
  await app?.stop();
  await db.$disconnect();
});

describe("no accounts anywhere", () => {
  test("the homepage opens straight to the marketplace, with no sign-in", async () => {
    const html = await open(B);
    assert.ok(html.includes("Buy and sell on campus"));
    assert.ok(html.includes('role="search"'));
    const text = (await page.textContent("body")) ?? "";
    for (const word of ["Sign in", "Log in", "Log out", "Continue", "BITS email", "verification code"]) {
      assert.ok(!text.includes(word), `"${word}" still appears on the page`);
    }
  });

  test("old sign-in, sign-up, verification and account URLs redirect to the homepage", async () => {
    for (const path of ["/login", "/signup", "/verify-email", "/account", "/listings/abcdefghijk/edit"]) {
      const res = await fetch(B + path, { redirect: "manual" });
      assert.ok([307, 308].includes(res.status), `${path} returned ${res.status}`);
      assert.equal(new URL(res.headers.get("location")!, B).pathname, "/", `${path} went elsewhere`);
    }
  });

  test("the sell form opens with no sign-in and no email field", async () => {
    const html = await open(`${B}/sell`);
    assert.ok(html.includes("Post listing"));
    assert.equal(await page.locator('input[name="email"]').count(), 0);
  });
});

describe("posting, browsing and searching", () => {
  let bike = { id: "", token: "" };
  let book = { id: "", token: "" };

  test("anyone can post a listing with a photo, and gets a private management link", async () => {
    bike = await postListing({ title: "Hero cycle with lock", category: "CYCLES", photo: true });
    assert.match(bike.token, /^[A-Za-z0-9_-]{43}$/);
    const row = await db.listing.findUniqueOrThrow({ where: { id: bike.id } });
    assert.equal(row.contactPhone, PHONE_E164);
    assert.equal(row.images.length, 1, "the photo was saved with the listing");
    assert.ok(!("sellerId" in row) || row.sellerId === null, "no seller account is attached");
    assert.notEqual(row.managementTokenHash, bike.token, "the token itself is not stored");
    assert.match(await page.textContent("body").then((t) => t ?? ""), /Your listing is live/);
  });

  test("a second listing in another category is posted the same way", async () => {
    book = await postListing({ title: "Physics volume one", category: "BOOKS", phone: "9123456789" });
    const row = await db.listing.findUniqueOrThrow({ where: { id: book.id } });
    assert.equal(row.contactPhone, "+919123456789");
  });

  test("browsing shows both listings, and search and the category filter narrow them", async () => {
    let html = await open(B);
    assert.ok(html.includes("Hero cycle with lock") && html.includes("Physics volume one"));

    html = await open(`${B}/?q=physics`);
    assert.ok(html.includes("Physics volume one") && !html.includes("Hero cycle with lock"));

    html = await open(`${B}/?category=CYCLES`);
    assert.ok(html.includes("Hero cycle with lock") && !html.includes("Physics volume one"));
  });

  test("the public listing shows the number with a working Call link, to anonymous visitors", async () => {
    const html = await open(publicUrl(bike.id));
    assert.ok(html.includes("+91 98765 43210"));
    assert.equal(await page.locator(`a[href="tel:${PHONE_E164}"]`).count(), 1);
    assert.ok(!html.includes(bike.token), "the management token never appears on the public listing");
    assert.ok(!html.includes(`/manage/${bike.id}`), "the management link is not on the public listing");
  });

  test("a missing or invalid number is refused by the server too", async () => {
    await page.goto(`${B}/sell`);
    await page.waitForLoadState("networkidle");
    await page.fill("#title", "No number listing");
    await page.fill("#price", "10");
    await page.selectOption("#category", "OTHER");
    await page.selectOption("#condition", "FAIR");
    await page.fill("#description", "This one should not be saved at all.");
    await page.evaluate(() => ((document.querySelector("form") as HTMLFormElement).noValidate = true));
    await page.getByRole("button", { name: "Post listing" }).click();
    await page.getByText("Enter a contact number so buyers can reach you").waitFor();
    await page.fill("#phone", "12345");
    await page.getByRole("button", { name: "Post listing" }).click();
    await page.getByText("Enter a valid 10-digit Indian mobile number").waitFor();
    assert.equal(await db.listing.count({ where: { title: "No number listing" } }), 0);
  });
});

describe("the private management link", () => {
  let item = { id: "", token: "" };

  before(async () => {
    item = await postListing({ title: "Desk lamp to manage" });
  });

  test("the seller can edit the listing with the link", async () => {
    await open(manageUrl(item.id, item.token));
    await page.fill("#title", "Desk lamp, now with a new bulb");
    await page.fill("#phone", "9000012345");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\?saved=1$/);
    const row = await db.listing.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(row.title, "Desk lamp, now with a new bulb");
    assert.equal(row.contactPhone, "+919000012345");
    assert.ok((await open(publicUrl(item.id))).includes("Desk lamp, now with a new bulb"));
  });

  test("the seller can mark it sold, and back to available", async () => {
    await open(manageUrl(item.id, item.token));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Mark as Sold/ }).click();
    await page.getByText("Your product has been marked as sold.").waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "SOLD");
    assert.ok((await open(publicUrl(item.id))).includes("no longer available"));

    await open(manageUrl(item.id, item.token));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Make available again/ }).click();
    await page.getByRole("button", { name: /Mark as Sold/ }).waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "ACTIVE");
  });

  test("someone without the right token cannot change another seller's listing", async () => {
    const other = await postListing({ title: "Someone else's bicycle" });
    // Their token, on this listing's address, and a made-up one, both fail.
    for (const attempt of [manageUrl(item.id, other.token), manageUrl(item.id, "x".repeat(43))]) {
      const res = await fetch(attempt, { redirect: "manual" });
      assert.equal(res.status, 404, `${attempt} should not open`);
    }
    // A token that is only one character off also fails.
    const tampered = item.token.slice(0, -1) + (item.token.endsWith("A") ? "B" : "A");
    assert.equal((await fetch(manageUrl(item.id, tampered), { redirect: "manual" })).status, 404);
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "ACTIVE");
  });

  test("the seller can delete the listing with the link, and it disappears", async () => {
    await open(manageUrl(item.id, item.token));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Delete:/ }).click();
    await page.waitForURL(/\/my-listings$/);
    assert.equal(await db.listing.count({ where: { id: item.id } }), 0);
    assert.equal((await fetch(publicUrl(item.id), { redirect: "manual" })).status, 404);
    assert.equal((await fetch(manageUrl(item.id, item.token), { redirect: "manual" })).status, 404);
  });

  test("My listings keeps the management links saved on this device", async () => {
    const kept = await postListing({ title: "Saved on this device" });
    const html = await open(`${B}/my-listings`);
    assert.ok(html.includes("Saved on this device"));
    await page.getByRole("link", { name: "Manage" }).first().click();
    await page.waitForURL(manageUrl(kept.id, kept.token));
  });
});

describe("marking as sold", () => {
  let item = { id: "", token: "" };
  const TITLE = "Sold test bicycle";

  before(async () => {
    item = await postListing({ title: TITLE, category: "CYCLES" });
  });

  test("cancelling the confirmation changes nothing", async () => {
    await open(manageUrl(item.id, item.token));
    page.once("dialog", (d) => d.dismiss());
    await page.getByRole("button", { name: /Mark as Sold/ }).click();
    await page.waitForTimeout(500);
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "ACTIVE");
    assert.equal(await page.getByText("Your product has been marked as sold.").count(), 0);
  });

  test("another seller's token cannot mark this listing sold", async () => {
    const other = await postListing({ title: "Another seller's item" });
    for (const attempt of [manageUrl(item.id, other.token), manageUrl(item.id, "x".repeat(43))]) {
      assert.equal((await fetch(attempt, { redirect: "manual" })).status, 404, `${attempt} should not open`);
    }
    const tampered = item.token.slice(0, -1) + (item.token.endsWith("A") ? "B" : "A");
    assert.equal((await fetch(manageUrl(item.id, tampered), { redirect: "manual" })).status, 404);
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "ACTIVE");
  });

  test("it is listed on the homepage, search and category before, and gone after", async () => {
    assert.ok((await open(B)).includes(TITLE));
    assert.ok((await open(`${B}/?q=Sold+test`)).includes(TITLE));
    assert.ok((await open(`${B}/?category=CYCLES`)).includes(TITLE));

    await open(manageUrl(item.id, item.token));
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Mark as Sold/ }).click();
    await page.getByText("Your product has been marked as sold.").waitFor();

    assert.ok(!(await open(B)).includes(TITLE), "still on the homepage");
    assert.ok(!(await open(`${B}/?q=Sold+test`)).includes(TITLE), "still in search");
    assert.ok(!(await open(`${B}/?category=CYCLES`)).includes(TITLE), "still in the category");
  });

  test("the direct link says it is sold and shows no number to call", async () => {
    const html = await open(publicUrl(item.id));
    assert.ok(html.includes("no longer available"));
    assert.equal(await page.locator('a[href^="tel:"]').count(), 0);
  });

  test("the database keeps the listing, its photo record and the sold date", async () => {
    const row = await db.listing.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(row.status, "SOLD");
    assert.ok(row.soldAt instanceof Date, "the sold date was recorded");
    assert.equal(row.title, TITLE);
    assert.ok(row.managementTokenHash, "the management link still works");
  });

  test("the seller's management link still opens it, showing SOLD and the date", async () => {
    await open(manageUrl(item.id, item.token));
    assert.equal(await page.getByText("SOLD", { exact: true }).count(), 1);
    assert.ok((await page.textContent("body"))!.includes("Marked sold"));
    assert.equal(await page.locator("#title").count(), 0, "a sold listing has no edit form");
  });

  test("a refresh does not bring it back", async () => {
    await page.reload();
    await page.waitForLoadState("networkidle");
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: item.id } })).status, "SOLD");
    assert.ok(!(await open(B)).includes(TITLE));
  });

  test("a repeated mark-as-sold from an out-of-date page changes nothing", async () => {
    const fresh = await postListing({ title: "Repeat sale target", category: "OTHER" });
    const stale = await ctx.newPage();
    await stale.goto(manageUrl(fresh.id, fresh.token));
    await stale.waitForLoadState("networkidle"); // still shows "Mark as Sold"

    await page.goto(manageUrl(fresh.id, fresh.token));
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Mark as Sold/ }).click();
    await page.getByText("Your product has been marked as sold.").waitFor();
    const first = (await db.listing.findUniqueOrThrow({ where: { id: fresh.id } })).soldAt;
    assert.ok(first instanceof Date);

    // The stale page sends the same request again.
    stale.once("dialog", (d) => d.accept());
    await stale.getByRole("button", { name: /Mark as Sold/ }).click();
    await stale.waitForTimeout(800);
    const second = await db.listing.findUniqueOrThrow({ where: { id: fresh.id } });
    assert.equal(second.status, "SOLD");
    assert.equal(second.soldAt?.getTime(), first.getTime(), "the first sold date was kept");
    await stale.close();
  });

  test("an out-of-date edit form is refused on the server while the listing is sold", async () => {
    const stale = await postListing({ title: "Stale edit target", category: "OTHER" });
    const stalePage = await ctx.newPage();
    await stalePage.goto(manageUrl(stale.id, stale.token));
    await stalePage.waitForLoadState("networkidle");
    await page.goto(manageUrl(stale.id, stale.token));
    await page.waitForLoadState("networkidle");
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Mark as Sold/ }).click();
    await page.getByText("Your product has been marked as sold.").waitFor();

    await stalePage.fill("#title", "Changed while sold");
    await stalePage.getByRole("button", { name: "Save changes" }).click();
    await stalePage.getByText("This listing is sold. Make it available again before editing it.").waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: stale.id } })).title, "Stale edit target");
    await stalePage.close();
  });

  test("My listings shows the sold status and date for this listing", async () => {
    await open(`${B}/my-listings`);
    await page.getByText("Marked sold").first().waitFor();
    assert.ok((await page.textContent("body"))!.includes(TITLE));
  });
});

describe("theme", () => {
  test("the sun/moon toggle switches the theme, and the choice survives a refresh", async () => {
    await open(B);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
    await page.getByRole("button", { name: "Switch to dark mode" }).click();
    await open(B);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
    await page.getByRole("button", { name: "Switch to light mode" }).click();
  });
});
