// Edge-safe JWT helpers, shared by proxy.ts and the server session code.
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "session";
export const SESSION_DAYS = 30;

/** `sid` names a row in the Session table; the server checks it on every request. */
export type SessionPayload = { userId: string; sid: string };

function getKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_SECRET must be set to at least 32 characters (openssl rand -base64 32)",
    );
  }
  return new TextEncoder().encode(secret);
}

export async function signSession(payload: SessionPayload, expiresAt: Date) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(getKey());
}

/** Checks the signature and expiry only; callers must still check the Session row. */
export async function verifySession(
  token: string | undefined,
): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getKey(), {
      algorithms: ["HS256"],
    });
    return typeof payload.userId === "string" && typeof payload.sid === "string"
      ? { userId: payload.userId, sid: payload.sid }
      : null;
  } catch {
    return null;
  }
}
