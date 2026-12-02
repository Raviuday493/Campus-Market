import type { Metadata } from "next";
import Image from "next/image";
import { photo } from "@/lib/photo";
import Link from "next/link";
import { Suspense } from "react";
import { CategoryIcon } from "@/components/category-icon";
import { ListingOwnerActions } from "@/components/listing-owner-actions";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS, formatPrice, timeAgo } from "@/lib/listing-options";

export const metadata: Metadata = { title: "My listings" };

export default function MyListingsPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">My listings</h1>
        <Link href="/sell" className="btn-primary">
          <span aria-hidden>+</span>&nbsp;New listing
        </Link>
      </div>
      <Suspense fallback={<RowsSkeleton />}>
        <MyListings />
      </Suspense>
    </div>
  );
}

async function MyListings() {
  const user = await requireUser("/my-listings");
  const listings = await db.listing.findMany({
    where: { sellerId: user.id },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      title: true,
      price: true,
      category: true,
      condition: true,
      images: true,
      status: true,
      createdAt: true,
    },
  });

  if (listings.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-100 text-amber-700">
          <CategoryIcon category="BOOKS" className="h-6 w-6" />
        </div>
        <p className="mt-4 font-semibold">You haven&apos;t listed anything yet</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">
          Snap a photo, set a price, and students on campus can find it. It takes about a minute.
        </p>
        <Link href="/sell" className="btn-primary mt-5">
          Post your first listing
        </Link>
      </div>
    );
  }

  const active = listings.filter((l) => l.status === "ACTIVE").length;
  const sold = listings.length - active;

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        <span className="font-semibold text-emerald-700">{active} available</span>
        {" · "}
        <span className="font-semibold text-stone-700">{sold} sold</span>
        {!user.emailVerified && (
          <>
            {" · "}
            <Link href="/verify-email?next=/my-listings" className="font-medium text-amber-800 underline">
              Verify your email to edit listings
            </Link>
          </>
        )}
      </p>
      <ul className="space-y-3">
        {listings.map((l) => {
          const isSold = l.status === "SOLD";
          return (
            <li
              key={l.id}
              className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-3 sm:flex-row sm:items-center"
            >
              <Link href={`/listings/${l.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                <div className="relative h-20 w-24 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                  {l.images[0] ? (
                    <Image
                      {...photo(l.images[0], 400)}
                      alt=""
                      fill
                      sizes="96px"
                      className={`object-cover ${isSold ? "grayscale" : ""}`}
                    />
                  ) : (
                    <div className="grid h-full place-items-center text-[11px] text-stone-400">No photo</div>
                  )}
                </div>
                <div className="min-w-0">
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      isSold ? "bg-stone-900 text-white" : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {isSold ? "Sold" : "Available"}
                  </span>
                  <p className="mt-1 truncate font-medium">{l.title}</p>
                  <p className="text-sm">
                    <span className={`font-semibold ${isSold ? "text-stone-400 line-through" : ""}`}>
                      {formatPrice(l.price)}
                    </span>
                    <span className="text-stone-500">
                      {" "}
                      · {CATEGORIES[l.category]} · {CONDITIONS[l.condition]} · {timeAgo(l.createdAt)}
                    </span>
                  </p>
                </div>
              </Link>
              <div className="sm:shrink-0">
                <ListingOwnerActions id={l.id} sold={isSold} title={l.title} showDelete={false} size="sm" />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RowsSkeleton() {
  return (
    <ul className="space-y-3" aria-busy="true" aria-label="Loading your listings">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="flex gap-3 rounded-xl border border-stone-200 bg-white p-3">
          <div className="h-20 w-24 animate-pulse rounded-lg bg-stone-200/60" />
          <div className="flex-1 space-y-2 py-1">
            <div className="h-3 w-16 animate-pulse rounded bg-stone-200/60" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-stone-200/60" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-stone-200/60" />
          </div>
        </li>
      ))}
    </ul>
  );
}
