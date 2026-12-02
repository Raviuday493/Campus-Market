import "server-only";
import { isIP } from "node:net";
import { headers } from "next/headers";

/**
 * Works out the client's IP address without trusting anything the client can
 * forge. Configure for your deployment:
 *
 *   CLIENT_IP_HEADER=x-real-ip    a header your platform sets and clients can't
 *                                 override (Vercel: x-real-ip, Cloudflare:
 *                                 cf-connecting-ip)
 *   TRUSTED_PROXY_HOPS=1          number of reverse proxies in front of the app
 *                                 that each append to X-Forwarded-For (nginx,
 *                                 Caddy, a load balancer)
 *
 * With neither set, the app assumes it is reached directly. Next.js only fills
 * in X-Forwarded-For when the client didn't send one, so the header can be
 * forged and is not used: in production this returns null and per-IP limits
 * fall back to one shared bucket (per-account limits still apply). In
 * development the local address is used.
 */
export async function getClientIp(): Promise<string | null> {
  const h = await headers();
  const named = process.env.CLIENT_IP_HEADER?.trim().toLowerCase();
  if (named) return normalizeIp(h.get(named)?.split(",")[0]);

  const hops = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "0", 10) || 0;
  const forwarded = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (hops > 0) return normalizeIp(forwarded[forwarded.length - hops]);
  if (process.env.NODE_ENV !== "production") return normalizeIp(forwarded.at(-1)) ?? "local";
  return null;
}

/** Validates an address; IPv6 is grouped by /64, since one device can rotate within it. */
export function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let ip = raw.trim();
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) return null;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::")
    ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
    : left;
  return `${groups.slice(0, 4).map((g) => g.padStart(4, "0")).join(":")}::/64`;
}
