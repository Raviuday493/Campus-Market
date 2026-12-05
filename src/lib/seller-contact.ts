import "server-only";
import type { Listing } from "@/generated/prisma/client";
import { getCurrentUser } from "./auth";
import { type ContactAccess, type ContactMethodKey, type OtherContact, contactAccess, readStoredOthers } from "./contact";

export type ListingContact = {
  phone: string | null;
  email: string | null;
  others: OtherContact[];
  preferred: ContactMethodKey | null;
};

type ContactFields = Pick<
  Listing,
  "contactPhone" | "contactEmail" | "contactOther" | "preferredContact" | "contactVisibility"
>;

/**
 * The only way a listing's contact details reach a page. Works out what the
 * current viewer may see, and returns the details only when they may see them,
 * so nothing is rendered or sent for anyone else. Decided per request on the
 * server; the browser never receives these details for a hidden listing.
 */
export async function listingContact(
  listing: ContactFields,
): Promise<{ access: ContactAccess; contact: ListingContact | null }> {
  const viewer = await getCurrentUser();
  const access = contactAccess(listing.contactVisibility, viewer);
  if (access.kind !== "shown") return { access, contact: null };
  return {
    access,
    contact: {
      phone: listing.contactPhone,
      email: listing.contactEmail,
      others: readStoredOthers(listing.contactOther),
      preferred: listing.preferredContact,
    },
  };
}
