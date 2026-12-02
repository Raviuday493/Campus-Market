import Image from "next/image";
import { photo } from "@/lib/photo";
import Link from "next/link";
import { CATEGORIES, CONDITIONS, formatPrice, timeAgo } from "@/lib/listing-options";
import type { Listing } from "@/generated/prisma/client";

export type CardListing = Pick<
  Listing,
  "id" | "title" | "price" | "category" | "condition" | "images" | "status" | "createdAt"
>;

export const CARD_SELECT = {
  id: true,
  title: true,
  price: true,
  category: true,
  condition: true,
  images: true,
  status: true,
  createdAt: true,
} as const;

export function ListingCard({ listing, priority = false }: { listing: CardListing; priority?: boolean }) {
  const cover = listing.images[0];
  const sold = listing.status === "SOLD";
  return (
    <Link
      href={`/listings/${listing.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-white transition hover:-translate-y-0.5 hover:shadow-md"
    >
      <div className="relative aspect-[4/3] bg-stone-100">
        {cover ? (
          <Image
            {...photo(cover, 800)}
            alt=""
            fill
            priority={priority}
            sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
            className={`object-cover transition group-hover:scale-[1.03] ${sold ? "grayscale" : ""}`}
          />
        ) : (
          <div className="grid h-full place-items-center text-xs text-stone-400">No photo</div>
        )}
        <span className="absolute bottom-2 left-2 rounded-md bg-white/90 px-1.5 py-0.5 text-[11px] font-medium text-stone-700 shadow-sm">
          {CONDITIONS[listing.condition]}
        </span>
        {sold && (
          <span className="absolute left-2 top-2 rounded-md bg-stone-900 px-2 py-0.5 text-xs font-semibold text-white">
            Sold
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col p-3">
        <p className={`text-base font-bold ${sold ? "text-stone-400 line-through" : "text-stone-900"}`}>
          {formatPrice(listing.price)}
        </p>
        <h3 className="mt-0.5 line-clamp-2 text-sm leading-snug text-stone-700">{listing.title}</h3>
        <p className="mt-auto pt-2 text-xs text-stone-500">
          {CATEGORIES[listing.category]} · {timeAgo(listing.createdAt)}
        </p>
      </div>
    </Link>
  );
}

export function ListingGridSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4" aria-busy="true" aria-label="Loading listings">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border border-stone-200 bg-white">
          <div className="aspect-[4/3] animate-pulse bg-stone-200/60" />
          <div className="space-y-2 p-3">
            <div className="h-4 w-16 animate-pulse rounded bg-stone-200/60" />
            <div className="h-3 w-full animate-pulse rounded bg-stone-200/60" />
            <div className="h-3 w-24 animate-pulse rounded bg-stone-200/60" />
          </div>
        </div>
      ))}
    </div>
  );
}
