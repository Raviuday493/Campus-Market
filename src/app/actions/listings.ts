"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseContactNumber } from "@/lib/contact";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS } from "@/lib/listing-options";
import { limitByIp } from "@/lib/rate-limit";
import { isManageTokenFormat, newManageToken, tokenMatches } from "@/lib/manage-token";
import type { FormState } from "@/lib/form-state";
import { deleteImages, MAX_IMAGES, pickImageFiles, saveImages } from "@/lib/uploads";

const listingSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Give it a title of at least 3 characters")
    .max(80, "Keep the title under 80 characters"),
  description: z
    .string()
    .trim()
    .min(10, "Add a few details (at least 10 characters)")
    .max(2000, "Keep the description under 2000 characters"),
  // An empty box is an error, not ₹0: sellers type 0 on purpose to give something away.
  price: z
    .string()
    .trim()
    .min(1, "Enter a price, or 0 if it's free")
    .transform(Number)
    .pipe(
      z
        .number({ error: "Enter a price in rupees, using digits only" })
        .int("Use whole rupees, without paise")
        .min(0, "Price can't be negative")
        .max(1_000_000, "Price can't be more than ₹10,00,000"),
    ),
  category: z.enum(Object.keys(CATEGORIES) as [keyof typeof CATEGORIES], {
    error: "Choose a category",
  }),
  condition: z.enum(Object.keys(CONDITIONS) as [keyof typeof CONDITIONS], {
    error: "Choose a condition",
  }),
});

export type OwnerActionResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND =
  "This link doesn't match a listing. Check that you copied the whole link, or the listing may have been deleted.";

function readFields(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    price: String(formData.get("price") ?? ""),
    category: String(formData.get("category") ?? ""),
    condition: String(formData.get("condition") ?? ""),
  };
}

/** Every listing needs a contact number; it is checked here, not only in the browser. */
function readContact(formData: FormData) {
  const result = parseContactNumber(String(formData.get("phone") ?? ""));
  return result.ok
    ? { ok: true as const, phone: result.value }
    : { ok: false as const, fieldErrors: { phone: [result.error] } };
}

function tooManyMessage(retryAfter: number) {
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  return `Too many attempts from this connection. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

export async function createListing(_: FormState, formData: FormData): Promise<FormState> {
  const values = { ...readFields(formData), phone: String(formData.get("phone") ?? "") };
  const limit = await limitByIp("create:ip");
  if (!limit.ok) return { error: tooManyMessage(limit.retryAfter), values };

  const parsed = listingSchema.safeParse(values);
  const contact = readContact(formData);
  if (!parsed.success || !contact.ok) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
        ...(contact.ok ? {} : contact.fieldErrors),
      },
      values,
    };
  }

  const files = pickImageFiles(formData);
  if (files.length > MAX_IMAGES) {
    return { fieldErrors: { images: [`Up to ${MAX_IMAGES} photos`] }, values };
  }
  const saved = await saveImages(files);
  if ("error" in saved) return { fieldErrors: { images: [saved.error] }, values };

  const { token, hash } = newManageToken();
  let listing: { id: string };
  try {
    listing = await db.listing.create({
      data: {
        ...parsed.data,
        contactPhone: contact.phone,
        contactVisibility: "PUBLIC",
        managementTokenHash: hash,
        images: saved.names,
      },
      select: { id: true },
    });
  } catch (error) {
    await deleteImages(saved.names); // don't leave orphaned photos behind
    throw error;
  }
  revalidatePath("/");
  // The private management link. It is shown to the seller once, here, and is not stored anywhere else.
  redirect(`/manage/${listing.id}/${token}?new=1`);
}

/**
 * Loads the listing a management token belongs to, or null. Every management
 * action goes through here, so a wrong or missing token changes nothing.
 */
async function managedListing(id: unknown, token: unknown) {
  if (typeof id !== "string" || !isManageTokenFormat(token)) return null;
  const listing = await db.listing.findUnique({ where: { id } });
  return listing && tokenMatches(token, listing.managementTokenHash) ? listing : null;
}

export async function updateListing(
  id: string,
  token: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = { ...readFields(formData), phone: String(formData.get("phone") ?? "") };
  const limit = await limitByIp("manage:ip");
  if (!limit.ok) return { error: tooManyMessage(limit.retryAfter), values };

  const listing = await managedListing(id, token);
  if (!listing) return { error: NOT_FOUND, values };
  // A sold listing can't be edited, so it can't be published again by accident.
  if (listing.status === "SOLD") {
    return { error: "This listing is sold. Make it available again before editing it.", values };
  }
  const parsed = listingSchema.safeParse(values);
  const contact = readContact(formData);
  if (!parsed.success || !contact.ok) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
        ...(contact.ok ? {} : contact.fieldErrors),
      },
      values,
    };
  }

  // Keep the photos the seller didn't remove, then add any new ones.
  const keep = new Set(formData.getAll("keepImages").map(String));
  const kept = listing.images.filter((n) => keep.has(n));
  const removed = listing.images.filter((n) => !keep.has(n));
  const files = pickImageFiles(formData);
  if (kept.length + files.length > MAX_IMAGES) {
    return { fieldErrors: { images: [`Up to ${MAX_IMAGES} photos in total`] }, values };
  }
  const saved = await saveImages(files);
  if ("error" in saved) return { fieldErrors: { images: [saved.error] }, values };

  try {
    await db.listing.update({
      where: { id: listing.id },
      data: { ...parsed.data, contactPhone: contact.phone, images: [...kept, ...saved.names] },
    });
  } catch (error) {
    await deleteImages(saved.names);
    throw error;
  }
  await deleteImages(removed);
  revalidatePath("/");
  revalidatePath(`/listings/${id}`);
  redirect(`/manage/${id}/${token}?saved=1`);
}

/**
 * Marks a listing sold, or available again. It stays in the database and keeps
 * its photos; it only leaves the public marketplace. The update only matches a
 * listing in the other state, so repeated requests change nothing and never
 * overwrite the date it was first marked sold.
 */
export async function setListingSold(id: string, token: string, sold: boolean): Promise<OwnerActionResult> {
  const limit = await limitByIp("manage:ip");
  if (!limit.ok) return { ok: false, error: tooManyMessage(limit.retryAfter) };
  const listing = await managedListing(id, token);
  if (!listing || typeof sold !== "boolean") return { ok: false, error: NOT_FOUND };

  await db.listing.updateMany({
    where: { id: listing.id, status: sold ? "ACTIVE" : "SOLD" },
    data: sold ? { status: "SOLD", soldAt: new Date() } : { status: "ACTIVE", soldAt: null },
  });
  revalidatePath("/");
  revalidatePath(`/listings/${listing.id}`);
  revalidatePath(`/manage/${listing.id}/${token}`);
  return { ok: true };
}

export type ManagedStatus = {
  id: string;
  /** MISSING when the listing was deleted or the token doesn't match. */
  status: "ACTIVE" | "SOLD" | "MISSING";
  soldAt: string | null;
};

/**
 * The current status of listings a device has saved links for, so My listings
 * can show sold and active ones. Each entry needs its own valid token.
 */
export async function listingStatuses(items: { id: string; token: string }[]): Promise<ManagedStatus[]> {
  const limit = await limitByIp("manage:ip");
  if (!limit.ok || !Array.isArray(items)) return [];
  const results: ManagedStatus[] = [];
  for (const item of items.slice(0, 100)) {
    const listing = await managedListing(item?.id, item?.token);
    results.push(
      listing
        ? { id: listing.id, status: listing.status, soldAt: listing.soldAt?.toISOString() ?? null }
        : { id: String(item?.id ?? ""), status: "MISSING", soldAt: null },
    );
  }
  return results;
}

export async function deleteListing(id: string, token: string): Promise<OwnerActionResult> {
  const limit = await limitByIp("manage:ip");
  if (!limit.ok) return { ok: false, error: tooManyMessage(limit.retryAfter) };
  const listing = await managedListing(id, token);
  if (!listing) return { ok: false, error: NOT_FOUND };
  await db.listing.deleteMany({ where: { id: listing.id } });
  await deleteImages(listing.images);
  revalidatePath("/");
  redirect("/my-listings");
}
