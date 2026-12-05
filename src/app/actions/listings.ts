"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { requireUser, requireVerifiedUser } from "@/lib/auth";
import { type ContactInput, parseContact } from "@/lib/contact";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS } from "@/lib/listing-options";
import { deleteImages, MAX_IMAGES, pickImageFiles, saveImages } from "@/lib/uploads";
import type { FormState } from "@/lib/form-state";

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

const GONE = "This listing no longer exists, or isn't yours. Refresh the page to see the latest.";

function readFields(formData: FormData) {
  return {
    title: String(formData.get("title") ?? ""),
    description: String(formData.get("description") ?? ""),
    price: String(formData.get("price") ?? ""),
    category: String(formData.get("category") ?? ""),
    condition: String(formData.get("condition") ?? ""),
  };
}

/** The contact fields as typed, echoed back when the form is refilled. */
function readContactValues(formData: FormData) {
  return {
    phone: String(formData.get("phone") ?? ""),
    email: String(formData.get("email") ?? ""),
    preferredContact: String(formData.get("preferredContact") ?? ""),
    contactVisibility: String(formData.get("contactVisibility") ?? ""),
  };
}

function readContact(formData: FormData) {
  const values = readContactValues(formData);
  return parseContact({
    phone: values.phone,
    email: values.email,
    preferred: values.preferredContact,
    visibility: values.contactVisibility,
    kinds: formData.getAll("otherKind").map(String),
    handles: formData.getAll("otherHandle").map(String),
  });
}

/** The listing columns that hold contact details, from validated input. */
function contactColumns(contact: ContactInput) {
  return {
    contactPhone: contact.phone,
    contactEmail: contact.email,
    contactOther: contact.others.length > 0 ? contact.others : Prisma.DbNull,
    preferredContact: contact.preferred,
    contactVisibility: contact.visibility,
  };
}

export async function createListing(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireVerifiedUser("/sell");
  const values = { ...readFields(formData), ...readContactValues(formData) };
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

  let listing: { id: string };
  try {
    listing = await db.listing.create({
      data: { ...parsed.data, ...contactColumns(contact.data), images: saved.names, sellerId: user.id },
      select: { id: true },
    });
  } catch (error) {
    await deleteImages(saved.names); // don't leave orphaned photos behind
    throw error;
  }
  revalidatePath("/");
  redirect(`/listings/${listing.id}`);
}

/**
 * Loads a listing only if the current user owns it, or null (deleted in
 * another tab, or someone else's). Editing requires a verified email; marking
 * sold and deleting don't, so unverified owners can still take listings down.
 */
async function ownedListing(id: unknown, { verified }: { verified: boolean }) {
  const user = verified ? await requireVerifiedUser() : await requireUser();
  if (typeof id !== "string") return null;
  const listing = await db.listing.findUnique({ where: { id } });
  return listing && listing.sellerId === user.id ? listing : null;
}

export async function updateListing(
  id: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const listing = await ownedListing(id, { verified: true });
  const values = readFields(formData);
  if (!listing) return { error: GONE, values: { ...values, ...readContactValues(formData) } };
  const parsed = listingSchema.safeParse(values);
  const contact = readContact(formData);
  if (!parsed.success || !contact.ok) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
        ...(contact.ok ? {} : contact.fieldErrors),
      },
      values: { ...values, ...readContactValues(formData) },
    };
  }

  // Keep the photos the user didn't remove, then add any new ones.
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
      data: { ...parsed.data, ...contactColumns(contact.data), images: [...kept, ...saved.names] },
    });
  } catch (error) {
    await deleteImages(saved.names);
    throw error;
  }
  await deleteImages(removed);
  revalidatePath("/");
  redirect(`/listings/${id}`);
}

export async function setListingSold(id: string, sold: boolean): Promise<OwnerActionResult> {
  const listing = await ownedListing(id, { verified: false });
  if (!listing || typeof sold !== "boolean") return { ok: false, error: GONE };
  await db.listing.update({
    where: { id: listing.id },
    data: { status: sold ? "SOLD" : "ACTIVE" },
  });
  revalidatePath("/");
  revalidatePath(`/listings/${listing.id}`);
  revalidatePath("/my-listings");
  return { ok: true };
}

export async function deleteListing(id: string): Promise<OwnerActionResult> {
  const listing = await ownedListing(id, { verified: false });
  if (!listing) return { ok: false, error: GONE };
  await db.listing.deleteMany({ where: { id: listing.id } });
  await deleteImages(listing.images);
  revalidatePath("/");
  redirect("/my-listings");
}
