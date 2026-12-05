import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { updateListing } from "@/app/actions/listings";
import { CopyLink } from "@/components/copy-link";
import { ListingForm } from "@/components/listing-form";
import { ListingOwnerActions } from "@/components/listing-owner-actions";
import { RememberListing } from "@/components/remember-listing";
import { db } from "@/lib/db";
import { isManageTokenFormat, tokenMatches } from "@/lib/manage-token";
import { formatPrice } from "@/lib/listing-options";
import { photo } from "@/lib/photo";

// The management link carries a secret: keep it out of search engines and out of the Referer header.
export const metadata: Metadata = {
  title: "Manage listing",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Params = PageProps<"/manage/[id]/[token]">["params"];
type SearchParams = PageProps<"/manage/[id]/[token]">["searchParams"];

export default function ManageListingPage({ params, searchParams }: PageProps<"/manage/[id]/[token]">) {
  return (
    <div className="mx-auto max-w-2xl">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-stone-100" />}>
        <ManageContent params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ManageContent({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { id, token } = await params;
  const sp = await searchParams;
  // Anything other than this listing's exact token gets the same not-found page.
  if (!isManageTokenFormat(token)) notFound();
  const listing = await db.listing.findUnique({ where: { id } });
  if (!listing || !tokenMatches(token, listing.managementTokenHash)) notFound();

  const sold = listing.status === "SOLD";
  const path = `/manage/${id}/${token}`;
  const isNew = sp.new === "1";
  const saved = sp.saved === "1";

  return (
    <div className="space-y-6">
      <RememberListing id={id} token={token} title={listing.title} />

      {isNew && (
        <section className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-sm text-emerald-900">
          <p className="text-base font-semibold">Your listing is live.</p>
          <p className="mt-1">
            Save this private link now. It is the only way to edit, mark sold or delete this listing, and it
            can&apos;t be shown again. Anyone with it can change the listing, so don&apos;t share it.
          </p>
          <div className="mt-3">
            <CopyLink path={path} />
          </div>
        </section>
      )}
      {saved && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Changes saved.
        </p>
      )}

      <div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
          <span
            className={`rounded-full px-2.5 py-1 ${sold ? "bg-stone-900 text-white" : "bg-emerald-100 text-emerald-800"}`}
          >
            {sold ? "SOLD" : "Available"}
          </span>
          {sold && listing.soldAt && (
            <span className="text-stone-600">Marked sold {formatDate(listing.soldAt)}</span>
          )}
          {sold && !listing.soldAt && <span className="text-stone-600">Marked sold (date not recorded)</span>}
          <span className="text-stone-500">Manage listing</span>
        </div>
        <h1 className="mt-2 text-2xl font-bold leading-tight">{listing.title}</h1>
        <p className="mt-1 text-lg font-semibold">{formatPrice(listing.price)}</p>
        <p className="mt-1 text-sm">
          <Link href={`/listings/${id}`} className="underline hover:text-stone-900">
            View the public listing
          </Link>
        </p>
      </div>

      {sold && (
        <p role="status" className="rounded-lg border border-stone-300 bg-stone-100 px-3 py-2 text-sm text-stone-800">
          This listing is sold. It has been removed from the marketplace, but it is kept here and in our records.
          Make it available again to edit it or show it on the marketplace.
        </p>
      )}

      <div className="rounded-2xl border border-stone-200 bg-white p-5">
        <p className="mb-3 text-sm font-medium">Status</p>
        <ListingOwnerActions id={id} token={token} sold={sold} title={listing.title} />
      </div>

      {!sold && (
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <h2 className="mb-4 text-lg font-semibold">Edit listing</h2>
        <ListingForm
          action={updateListing.bind(null, id, token)}
          submitLabel="Save changes"
          contactPhone={listing.contactPhone ?? ""}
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
      </div>
      )}
    </div>
  );
}

function formatDate(date: Date) {
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}
