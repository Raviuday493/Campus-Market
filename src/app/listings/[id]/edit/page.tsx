import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { updateListing } from "@/app/actions/listings";
import { ListingForm } from "@/components/listing-form";
import { requireVerifiedUser } from "@/lib/auth";
import { readStoredOthers } from "@/lib/contact";
import { db } from "@/lib/db";
import { photo } from "@/lib/photo";

export const metadata: Metadata = { title: "Edit listing" };

export default function EditListingPage({ params }: PageProps<"/listings/[id]/edit">) {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-5 text-2xl font-bold">Edit listing</h1>
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-stone-50" />}>
          <EditForm params={params} />
        </Suspense>
      </div>
    </div>
  );
}

async function EditForm({ params }: { params: PageProps<"/listings/[id]/edit">["params"] }) {
  const { id } = await params;
  const user = await requireVerifiedUser(`/listings/${id}/edit`);
  const listing = await db.listing.findUnique({ where: { id } });
  if (!listing || listing.sellerId !== user.id) notFound();

  return (
    <ListingForm
      action={updateListing.bind(null, listing.id)}
      submitLabel="Save changes"
      contact={{
        phone: listing.contactPhone ?? "",
        email: listing.contactEmail ?? "",
        preferred: listing.preferredContact ?? "",
        visibility: listing.contactVisibility,
        others: readStoredOthers(listing.contactOther),
      }}
      initial={{
        title: listing.title,
        description: listing.description,
        price: String(listing.price),
        category: listing.category,
        condition: listing.condition,
        images: listing.images,
        imageUrls: Object.fromEntries(listing.images.map((n) => [n, photo(n, 400).src])),
      }}
    />
  );
}
