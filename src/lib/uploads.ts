import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { cloudinaryConfig, deletePhoto, uploadPhoto } from "./cloudinary";

// UPLOAD_DIR lets automated tests keep their files out of the real folder.
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const CONTENT_TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]),
);

/** Only names we generated ourselves are valid: uuid + known extension. */
export const UPLOAD_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Checks the file's leading bytes, so a renamed file can't pass as an image. */
function sniffType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "image/png";
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

export function pickImageFiles(formData: FormData): File[] {
  return formData
    .getAll("images")
    .filter((f): f is File => f instanceof File && f.size > 0);
}

/** Validates every file first, then writes them; returns stored names or an error. */
export async function saveImages(
  files: File[],
): Promise<{ names: string[] } | { error: string }> {
  const prepared: { bytes: Uint8Array; ext: string }[] = [];
  for (const file of files) {
    if (file.size > MAX_IMAGE_BYTES) {
      return { error: `"${file.name}" is larger than 3 MB.` };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffType(bytes);
    if (!type) return { error: `"${file.name}" is not a JPEG, PNG or WebP image.` };
    prepared.push({ bytes, ext: EXTENSIONS[type] });
  }

  const cloud = cloudinaryConfig();
  if (cloud) {
    const named = prepared.map((p) => ({ ...p, name: `${randomUUID()}.${p.ext}` }));
    const results = await Promise.all(
      named.map((p) => uploadPhoto(cloud, p.name, p.bytes, CONTENT_TYPES[p.ext])),
    );
    if (results.every(Boolean)) return { names: named.map((p) => p.name) };
    await deleteImages(named.filter((_, i) => results[i]).map((p) => p.name));
    return { error: "We couldn't upload your photos just now. Please try again in a moment." };
  }

  await mkdir(UPLOAD_DIR, { recursive: true });
  const names: string[] = [];
  for (const { bytes, ext } of prepared) {
    const name = `${randomUUID()}.${ext}`;
    await writeFile(path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, name), bytes);
    names.push(name);
  }
  return { names };
}

export async function deleteImages(names: string[]) {
  const cloud = cloudinaryConfig();
  if (cloud) {
    await Promise.all(names.filter((n) => UPLOAD_NAME.test(n)).map((n) => deletePhoto(cloud, n)));
    return;
  }
  await Promise.all(
    names
      .filter((n) => UPLOAD_NAME.test(n))
      .map((n) => unlink(path.join(/*turbopackIgnore: true*/ UPLOAD_DIR, n)).catch(() => {})),
  );
}
