import "server-only";
import { getCurrentUser } from "./auth";
import { db } from "./db";

export type SellerContact = {
  email: string;
  phone: string | null;
  hostel: string | null;
};

/**
 * The only way to read a seller's email, phone or hostel. Returns null unless
 * the viewer is signed in with a verified email, so the details are never
 * fetched, let alone rendered or sent, for anyone else.
 */
export async function getSellerContact(listingId: string): Promise<SellerContact | null> {
  const viewer = await getCurrentUser();
  if (!viewer?.emailVerified) return null;
  const listing = await db.listing.findUnique({
    where: { id: listingId },
    select: { seller: { select: { email: true, phone: true, hostel: true } } },
  });
  return listing?.seller ?? null;
}
