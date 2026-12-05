/**
 * Problems with the server's configuration. In production the server refuses
 * to start if there are any (see src/instrumentation.ts).
 */
export function configProblems(): string[] {
  const problems: string[] = [];
  const env = process.env;
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is not set");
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
        "(or IP_RATE_LIMITS=off); see src/lib/client-ip.ts",
    );
  }
  return problems;
}
