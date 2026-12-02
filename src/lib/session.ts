import "server-only";
import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { db } from "./db";
import {
  SESSION_COOKIE,
  SESSION_DAYS,
  signSession,
  verifySession,
} from "./session-token";

/** Starts a new signed-in session (one device) for the user. */
export async function createSession(userId: string) {
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  const sid = randomBytes(32).toString("base64url");
  await db.session.create({ data: { id: sid, userId, expiresAt } });
  // Housekeeping: drop this user's expired sessions.
  await db.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });

  const token = await signSession({ userId, sid }, expiresAt);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/** The verified token payload, or null. Doesn't check the database. */
export async function getSessionToken() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySession(token);
}

/** Signs out this device: the session row is deleted, so a copied cookie stops working. */
export async function deleteSession() {
  const session = await getSessionToken();
  if (session) await db.session.deleteMany({ where: { id: session.sid } });
  (await cookies()).delete(SESSION_COOKIE);
}

/** Signs the user out on every device. */
export async function revokeAllSessions(userId: string) {
  await db.session.deleteMany({ where: { userId } });
}
