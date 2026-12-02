// The whole student journey, configured as in production: photos go to
// (a stand-in for) Cloudinary and the pages run on a phone-sized screen.
import { CAMPUS_DOMAIN, TEST_DATABASE_URL, assertTestDatabase } from "../helpers/env";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import bcrypt from "bcryptjs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { PrismaClient } from "@/generated/prisma/client";
import { startApp } from "../helpers/app-server";
import { MOCK_CLOUD, startMockCloudinary } from "../helpers/mock-cloudinary";

assertTestDatabase();

const PORT = Number(process.env.E2E_PORT_3 ?? 3313);
const B = `http://localhost:${PORT}`;
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const GPS_MARKER = "GPS-SECRET-28.3670N-75.5870E";
const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true };

let app: Awaited<ReturnType<typeof startApp>>;
let cloud: Awaited<ReturnType<typeof startMockCloudinary>>;
let browser: Browser;
let tmp: string;
const cdnRequests: string[] = [];

const seller = { name: "Asha Seller", email: `journey.seller@${CAMPUS_DOMAIN}`, password: "seller-pass-123", phone: "98765 01234" };
const buyer = { name: "Ravi Buyer", email: `journey.buyer@${CAMPUS_DOMAIN}`, password: "buyer-pass-123" };
const TITLE = "Cosmos bicycle with lock and lights";
let listingId = "";
let sellerPage: Page;
let buyerPage: Page;

async function newContext(): Promise<BrowserContext> {
  const ctx = await browser.newContext(PHONE);
  // Serve Cloudinary's CDN from the test, recording what pages ask for.
  await ctx.route("https://res.cloudinary.com/**", (route) => {
    cdnRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
  });
  return ctx;
}

async function go(page: Page, p: string) {
  await page.goto(B + p);
  await page.waitForLoadState("networkidle");
}

async function login(page: Page, s: { email: string; password: string }) {
  await go(page, "/login");
  await page.fill("#email", s.email);
  await page.fill("#password", s.password);
  await page.click('form button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.waitForLoadState("networkidle");
}

/** Reads a JPEG's pixel size from its SOF marker. */
function jpegSize(buf: Buffer) {
  for (let i = 2; i < buf.length; ) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** A 3000×2200 camera-style JPEG carrying an EXIF block with a fake GPS location. */
async function cameraPhoto(page: Page) {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 3000;
    c.height = 2200;
    const ctx = c.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 3000, 2200);
    g.addColorStop(0, "#2a6f97");
    g.addColorStop(1, "#f4a261");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 3000, 2200);
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
      ctx.fillRect((i * 97) % 3000, (i * 53) % 2200, 60, 40);
    }
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.97));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const jpeg = Buffer.from(b64, "base64");
  const payload = Buffer.concat([Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\0", "latin1"), Buffer.from(GPS_MARKER)]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.alloc(2), payload]);
  app1.writeUInt16BE(payload.length + 2, 2);
  const withExif = Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
  const file = path.join(tmp, "IMG_2041.jpg");
  fs.writeFileSync(file, withExif);
  return { file, bytes: withExif };
}

before(async () => {
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit" CASCADE`);
  cloud = await startMockCloudinary();
  app = await startApp(PORT, cloud.env);
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" },
  );
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cm-journey-"));
  // The second student already has a verified account.
  await db.user.create({
    data: { name: buyer.name, email: buyer.email, passwordHash: await bcrypt.hash(buyer.password, 4), emailVerified: true },
  });
});

after(async () => {
  await browser?.close();
  await app?.stop();
  await cloud?.close();
  await db.$executeRawUnsafe(`TRUNCATE "User", "RateLimit" CASCADE`);
  await db.$disconnect();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

describe("launch journey (production configuration, phone screen)", () => {
  test("1-4. a student opens the site, signs up with a campus email, gets a code and verifies", async () => {
    sellerPage = await (await newContext()).newPage();
    await go(sellerPage, "/");
    await sellerPage.getByRole("heading", { name: "Buy and sell on campus" }).waitFor();
    await sellerPage.getByRole("link", { name: /Sell/ }).first().click();
    await sellerPage.waitForURL(/\/login/);
    await go(sellerPage, "/signup");
    await sellerPage.fill("#name", seller.name);
    await sellerPage.fill("#email", seller.email);
    await sellerPage.fill("#password", seller.password);
    await sellerPage.fill("#phone", seller.phone);
    await sellerPage.click('form button[type="submit"]');
    await sellerPage.waitForURL(/\/verify-email/);

    const email = app.mock.sentTo(seller.email);
    assert.equal(email.length, 1);
    assert.equal(email[0].subject, "Verify your Campus Marketplace email");
    await sellerPage.getByLabel("Digit 1 of 6").click();
    await sellerPage.keyboard.type(app.mock.latestCode(seller.email), { delay: 20 });
    await sellerPage.waitForURL(`${B}/`);
    assert.equal((await db.user.findUniqueOrThrow({ where: { email: seller.email } })).emailVerified, true);
  });

  test("5. the student logs out and logs back in", async () => {
    await sellerPage.getByRole("button", { name: /^Account menu for / }).click();
    await sellerPage.getByRole("button", { name: "Log out", exact: true }).click();
    await sellerPage.getByRole("link", { name: "Log in" }).waitFor();
    await login(sellerPage, seller);
    assert.equal(new URL(sellerPage.url()).pathname, "/");
  });

  test("6. the student posts a listing with a phone photo; it is shrunk, stripped of GPS data and stored on Cloudinary", async () => {
    await go(sellerPage, "/sell");
    const big = await cameraPhoto(sellerPage);
    assert.ok(big.bytes.includes(GPS_MARKER), "the original carries the GPS marker");
    const small = path.join(tmp, "lock.png");
    fs.writeFileSync(small, PNG);

    await sellerPage.setInputFiles('input[type="file"]:not([name])', [big.file, small]);
    await sellerPage.getByRole("button", { name: "Remove lock.png" }).waitFor();
    await sellerPage.fill("#title", TITLE);
    await sellerPage.fill("#price", "2500");
    await sellerPage.selectOption("#category", "CYCLES");
    await sellerPage.selectOption("#condition", "GOOD");
    await sellerPage.fill("#description", "Rides well, new brake pads. Pick up from Bhagirath Bhawan.");
    await sellerPage.click('form button[type="submit"]');
    await sellerPage.waitForURL(/\/listings\/[a-z0-9]+$/);
    listingId = new URL(sellerPage.url()).pathname.split("/").pop()!;

    const listing = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
    assert.equal(listing.images.length, 2);
    const [jpgName, pngName] = listing.images;
    assert.match(jpgName, /\.jpg$/);
    const uploaded = cloud.uploads.get(`campus-marketplace/${jpgName.replace(/\.jpg$/, "")}`);
    assert.ok(uploaded, "the photo is on Cloudinary");
    assert.ok(!uploaded.includes(GPS_MARKER), "GPS data was removed");
    const size = jpegSize(uploaded)!;
    assert.ok(size.width <= 2000 && size.height <= 2000, `shrunk to ${size.width}x${size.height}`);
    assert.ok(uploaded.length < big.bytes.length, "smaller than the original");
    assert.deepEqual(cloud.uploads.get(`campus-marketplace/${pngName.replace(/\.png$/, "")}`), PNG);
    assert.deepEqual(cloud.rejected, []);
    assert.equal(fs.readdirSync(app.uploadDir).length, 0, "nothing written to local disk");

    // The page shows the photos from Cloudinary, and the CSP lets them load.
    const cover = sellerPage.getByRole("img", { name: TITLE });
    assert.match((await cover.getAttribute("src"))!, new RegExp(`^https://res\\.cloudinary\\.com/${MOCK_CLOUD.cloudName}/image/upload/c_limit,w_1600,f_auto,q_auto/campus-marketplace/`));
    assert.ok(await cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0));
  });

  test("7-8. another student finds it by search and opens it", async () => {
    buyerPage = await (await newContext()).newPage();
    await login(buyerPage, buyer);
    await buyerPage.fill("#search", "cosmos bicycle");
    await buyerPage.keyboard.press("Enter");
    await buyerPage.waitForURL(/q=cosmos/);
    await buyerPage.waitForLoadState("networkidle");
    const card = buyerPage.locator(`a[href="/listings/${listingId}"]`);
    await card.waitFor();
    assert.ok((await card.textContent())!.includes("₹2,500"));
    assert.ok(await card.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0));
    await card.click();
    await buyerPage.waitForURL(`${B}/listings/${listingId}`);
    await buyerPage.getByRole("heading", { name: TITLE }).waitFor();
  });

  test("9. the second student can contact the seller", async () => {
    const wa = await buyerPage.getByRole("link", { name: "WhatsApp" }).getAttribute("href");
    assert.ok(wa?.startsWith("https://wa.me/919876501234?text="), wa ?? "");
    assert.ok(decodeURIComponent(wa!).includes(TITLE));
    const mail = await buyerPage.getByRole("link", { name: "Email" }).getAttribute("href");
    assert.ok(mail?.startsWith(`mailto:${seller.email}?`));
  });

  test("10. the seller edits the listing, removes a photo and marks it sold", async () => {
    const before = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
    await go(sellerPage, `/listings/${listingId}/edit`);
    await sellerPage.fill("#price", "2200");
    await sellerPage.getByRole("button", { name: "Remove this photo" }).nth(1).click();
    await sellerPage.click('form button[type="submit"]');
    await sellerPage.waitForURL(`${B}/listings/${listingId}`);
    const after = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
    assert.equal(after.price, 2200);
    assert.deepEqual(after.images, [before.images[0]]);
    assert.ok(cloud.destroyed.includes(`campus-marketplace/${before.images[1].replace(/\.\w+$/, "")}`), "removed photo deleted from Cloudinary");

    await go(sellerPage, "/my-listings");
    await sellerPage.getByRole("button", { name: `Mark as sold: ${TITLE}` }).click();
    await sellerPage.getByRole("button", { name: `Mark as available: ${TITLE}` }).waitFor();
    assert.equal((await db.listing.findUniqueOrThrow({ where: { id: listingId } })).status, "SOLD");

    await go(buyerPage, `/listings/${listingId}`);
    await buyerPage.getByText("This item has been sold").waitFor();
    assert.equal(await buyerPage.getByRole("link", { name: "WhatsApp" }).count(), 0);
  });

  test("11. visitors who aren't signed in or verified can't see contact details or act", async () => {
    await db.listing.update({ where: { id: listingId }, data: { status: "ACTIVE" } });
    const anon = await (await newContext()).newPage();
    await go(anon, `/listings/${listingId}`);
    await anon.getByText("Log in with your campus email to contact").waitFor();
    for (const rsc of [false, true]) {
      const html = await (await fetch(`${B}/listings/${listingId}`, { headers: rsc ? { rsc: "1" } : {} })).text();
      assert.ok(!html.includes(seller.email) && !html.includes("9876501234"), `rsc=${rsc}`);
    }
    for (const p of ["/sell", "/my-listings", `/listings/${listingId}/edit`]) {
      await go(anon, p);
      assert.equal(new URL(anon.url()).pathname, "/login", p);
    }
    // The buyer can't edit the seller's listing.
    await go(buyerPage, `/listings/${listingId}/edit`);
    await buyerPage.getByText("We couldn't find that").waitFor();
    assert.equal(await buyerPage.getByRole("button", { name: /Mark as sold/ }).count(), 0);
  });

  test("the seller deletes the listing and its photos leave Cloudinary", async () => {
    const { images } = await db.listing.findUniqueOrThrow({ where: { id: listingId } });
    await go(sellerPage, `/listings/${listingId}`);
    sellerPage.once("dialog", (d) => d.accept());
    await sellerPage.getByRole("button", { name: `Delete: ${TITLE}` }).click();
    await sellerPage.waitForURL(`${B}/my-listings`);
    assert.equal(await db.listing.count({ where: { id: listingId } }), 0);
    for (const n of images) assert.ok(!cloud.uploads.has(`campus-marketplace/${n.replace(/\.\w+$/, "")}`));
  });

  test("if Cloudinary is down, posting shows a friendly error and nothing is saved", async () => {
    await go(sellerPage, "/sell");
    const f = path.join(tmp, "desk.png");
    fs.writeFileSync(f, PNG);
    await sellerPage.setInputFiles('input[type="file"]:not([name])', [f]);
    await sellerPage.getByRole("button", { name: "Remove desk.png" }).waitFor();
    await sellerPage.fill("#title", "Study desk");
    await sellerPage.fill("#price", "800");
    await sellerPage.selectOption("#category", "FURNITURE");
    await sellerPage.selectOption("#condition", "FAIR");
    await sellerPage.fill("#description", "Sturdy desk, a few scratches.");
    cloud.failNext(5);
    await sellerPage.click('form button[type="submit"]');
    await sellerPage.getByText("We couldn't upload your photos just now").waitFor();
    assert.equal(await db.listing.count({ where: { title: "Study desk" } }), 0);
    // The photo is still attached, so trying again works.
    cloud.failNext(0);
    await sellerPage.click('form button[type="submit"]');
    await sellerPage.waitForURL(/\/listings\/[a-z0-9]+$/);
    assert.equal((await db.listing.findFirstOrThrow({ where: { title: "Study desk" } })).images.length, 1);
  });

  test("the server never logged the Cloudinary secret, codes or the email API key", () => {
    const log = app.log();
    assert.ok(!log.includes(MOCK_CLOUD.apiSecret));
    assert.ok(!log.includes("re_test_key"));
    for (const e of app.mock.history) assert.ok(!log.includes(e.text.match(/\b(\d{6})\b/)![1]));
    assert.ok(cdnRequests.length > 0, "photos were requested from the CDN");
  });
});
