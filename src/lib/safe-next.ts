// Safe to import from client components.

/**
 * Returns `value` if it is a path on this site, otherwise `fallback`.
 * Rejects absolute URLs, protocol-relative `//host` and `/\host` (which
 * browsers treat as `//host`), and control characters.
 */
export function safeNextPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string" || !value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) {
    return fallback;
  }
  try {
    const base = "http://local.invalid";
    return new URL(value, base).origin === base ? value : fallback;
  } catch {
    return fallback;
  }
}
