import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Listings have no owner account, so the seller gets a private management
 * link when the listing is posted. Its token is 256 random bits: only a hash
 * of it is stored, and it is never shown on public pages.
 */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;

export function newManageToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashManageToken(token) };
}

export function hashManageToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** True only for the token that was issued for this listing. Constant-time. */
export function tokenMatches(token: unknown, storedHash: string | null): boolean {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return false;
  if (!storedHash || !HASH_PATTERN.test(storedHash)) return false;
  const given = Buffer.from(hashManageToken(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return timingSafeEqual(given, stored);
}

export function isManageTokenFormat(token: unknown): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}
