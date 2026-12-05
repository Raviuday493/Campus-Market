// Signing in from browser tests, now that login is by emailed code.
import { randomBytes } from "node:crypto";
import type { BrowserContext, Page } from "playwright-core";
import type { PrismaClient } from "@/generated/prisma/client";
import { signSession } from "@/lib/session-token";

/** Types into the six boxes; the form submits itself when the last digit lands. */
export async function typeCode(page: Page, code: string) {
  await page.getByLabel("Digit 1 of 6").click();
  await page.keyboard.type(code, { delay: 20 });
}

/**
 * Signs in (creating the account the first time) with the code emailed to
 * `email`, read from the mock Resend server. Waits until the app has moved on.
 */
export async function loginWithCode(
  page: Page,
  base: string,
  email: string,
  latestCode: (email: string) => string,
  next = "",
) {
  await page.goto(`${base}/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await page.waitForLoadState("networkidle");
  await page.fill("#email", email);
  await page.click('form button[type="submit"]');
  await page.getByLabel("Digit 1 of 6").waitFor();
  await typeCode(page, latestCode(email));
  // The success message can be replaced by the redirect almost at once, so wait for the page change itself.
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.waitForLoadState("networkidle");
}

/**
 * Gives the browser a session for a user without going through the login
 * form, like a session from before email codes. Used to test what an
 * unverified student who is signed in can and can't do.
 */
export async function addSessionFor(db: PrismaClient, ctx: BrowserContext, base: string, userId: string) {
  const sid = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await db.session.create({ data: { id: sid, userId, expiresAt } });
  const token = await signSession({ userId, sid }, expiresAt);
  await ctx.addCookies([{ name: "session", value: token, url: base }]);
  return token;
}
