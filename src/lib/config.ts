/** Email domains allowed to sign up. Empty means nobody can (fails closed). */
export function allowedDomains() {
  return (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}

export function isCampusEmail(email: string) {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return allowedDomains().includes(domain);
}

/**
 * Problems with the server's configuration. In production the server refuses
 * to start if there are any (see src/instrumentation.ts).
 */
export function configProblems(): string[] {
  const problems: string[] = [];
  const env = process.env;
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is not set");
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    problems.push("SESSION_SECRET must be at least 32 characters (openssl rand -base64 32)");
  }
  if (allowedDomains().length === 0) {
    problems.push("ALLOWED_EMAIL_DOMAINS is empty, so nobody could sign up");
  }
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    problems.push("RESEND_API_KEY and EMAIL_FROM must be set to send verification codes");
  }
  const cloudinary = [env.CLOUDINARY_CLOUD_NAME, env.CLOUDINARY_API_KEY, env.CLOUDINARY_API_SECRET].filter(
    (v) => v?.trim(),
  ).length;
  if (cloudinary > 0 && cloudinary < 3) {
    problems.push("Set all of CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET, or none");
  } else if (cloudinary === 0 && env.VERCEL) {
    problems.push("Vercel has no lasting disk for photos: set the CLOUDINARY_* variables");
  }
  const hops = Number.parseInt(env.TRUSTED_PROXY_HOPS ?? "0", 10) || 0;
  if (!env.CLIENT_IP_HEADER && hops < 1 && env.IP_RATE_LIMITS !== "off") {
    problems.push(
      "Set CLIENT_IP_HEADER or TRUSTED_PROXY_HOPS so per-IP rate limits can identify clients " +
        "(or IP_RATE_LIMITS=off to rely on per-account limits only); see src/lib/client-ip.ts",
    );
  }
  return problems;
}
