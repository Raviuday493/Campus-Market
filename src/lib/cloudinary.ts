import "server-only";
import { createHash } from "node:crypto";

/**
 * Photo storage on Cloudinary (https://cloudinary.com), used when
 * CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are all
 * set. Hosts like Vercel have no lasting disk, so production needs this.
 *
 * Stored names stay the same as on disk (`<uuid>.<ext>`); on Cloudinary the
 * photo lives at public id `campus-marketplace/<uuid>`. Uploads and deletes
 * are signed server-side with the API secret, which never reaches browsers.
 */

export const CLOUDINARY_FOLDER = "campus-marketplace";
/** Widths we ask Cloudinary for, so each photo has a few cached sizes. */
export const PHOTO_WIDTHS = [400, 800, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];

type Config = { cloudName: string; apiKey: string; apiSecret: string };

export function cloudinaryConfig(): Config | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

/** Cloudinary's request signature: sorted `key=value` pairs joined by `&`, plus the secret, SHA-1. */
export function signParams(params: Record<string, string | number>, apiSecret: string) {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(toSign + apiSecret).digest("hex");
}

/** Tests point this at a local mock; only loopback URLs are accepted. */
function apiBase(): string | null {
  const override = process.env.CLOUDINARY_API_BASE_URL;
  if (!override) return "https://api.cloudinary.com";
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override) ? override : null;
}

export function publicIdFor(name: string) {
  return `${CLOUDINARY_FOLDER}/${name.replace(/\.[a-z]+$/, "")}`;
}

/** Delivery URL, resized and in the best format for the browser (WebP/AVIF), metadata stripped. */
export function cloudinaryUrl(cloudName: string, name: string, width: PhotoWidth) {
  return `https://res.cloudinary.com/${cloudName}/image/upload/c_limit,w_${width},f_auto,q_auto/${publicIdFor(name)}`;
}

async function call(cfg: Config, endpoint: "upload" | "destroy", params: Record<string, string | number>, file?: Blob) {
  const base = apiBase();
  if (!base) {
    console.error("[photos] CLOUDINARY_API_BASE_URL may only point at a local test server.");
    return false;
  }
  const form = new FormData();
  const signed = { ...params, timestamp: Math.floor(Date.now() / 1000) };
  for (const [k, v] of Object.entries(signed)) form.set(k, String(v));
  form.set("api_key", cfg.apiKey);
  form.set("signature", signParams(signed, cfg.apiSecret));
  if (file) form.set("file", file);
  try {
    const res = await fetch(`${base}/v1_1/${encodeURIComponent(cfg.cloudName)}/image/${endpoint}`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return true;
    // Cloudinary's error body explains the problem (bad key, wrong cloud name…); it holds no secrets.
    const detail = await res.text().catch(() => "");
    console.error(`[photos] Cloudinary ${endpoint} failed: HTTP ${res.status} ${detail.slice(0, 300)}`);
  } catch (error) {
    console.error(`[photos] Could not reach Cloudinary (${endpoint}): ${(error as Error).name}`);
  }
  return false;
}

export function uploadPhoto(cfg: Config, name: string, bytes: Uint8Array, type: string) {
  return call(cfg, "upload", { public_id: publicIdFor(name), overwrite: "false" }, new Blob([bytes as BlobPart], { type }));
}

export function deletePhoto(cfg: Config, name: string) {
  return call(cfg, "destroy", { public_id: publicIdFor(name), invalidate: "true" });
}
