import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS, formatPrice, timeAgo } from "@/lib/listing-options";
import { normalizePhone } from "@/lib/phone";
import { photo } from "@/lib/photo";

export const metadata: Metadata = { title: "Listing" };

type Params = PageProps<"/listings/[id]">["params"];

export default function ListingPage({ params }: PageProps<"/listings/[id]">) {
  return (
    <div>
      <Link href="/" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-900">
        <span aria-hidden>←</span> All listings
      </Link>
      <Suspense fallback={<DetailSkeleton />}>
        <ListingDetail params={params} />
      </Suspense>
    </div>
  );
}

async function ListingDetail({ params }: { params: Params }) {
  const { id } = await params;
  // A missing id gets a real 404 from proxy.ts; this catches a listing deleted mid-request.
  const listing = await db.listing.findUnique({ where: { id } });
  if (!listing) notFound();

  const sold = listing.status === "SOLD";
  const [cover, ...rest] = listing.images;
  return (
    <article className="mt-4 grid gap-6 md:grid-cols-[3fr_2fr] md:gap-8">
      <div className="space-y-3">
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-stone-200 bg-stone-100">
          {cover ? (
            <Image
              {...photo(cover, 1600)}
              alt={listing.title}
              fill
              priority
              sizes="(min-width: 768px) 60vw, 100vw"
              className={`object-contain ${sold ? "opacity-60" : ""}`}
            />
          ) : (
            <div className="grid h-full place-items-center text-stone-400">No photo</div>
          )}
          {sold && (
            <span className="absolute left-3 top-3 rounded-md bg-stone-900 px-2.5 py-1 text-sm font-semibold text-white">
              Sold
            </span>
          )}
        </div>
        {rest.length > 0 && (
          <ul className="grid grid-cols-3 gap-3">
            {rest.map((img, i) => (
              <li key={img}>
                <a
                  href={photo(img, 1600).src}
                  target="_blank"
                  rel="noopener"
                  className="relative block aspect-square overflow-hidden rounded-lg border border-stone-200 bg-stone-100"
                  aria-label={`Open photo ${i + 2} of ${listing.images.length} in a new tab`}
                >
                  <Image {...photo(img, 400)} alt="" fill sizes="20vw" className="object-cover" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-5">
        <div>
          <div className="flex flex-wrap gap-2 text-xs font-medium">
            <span className="rounded-full bg-stone-200 px-2.5 py-1">{CATEGORIES[listing.category]}</span>
            <span className="rounded-full bg-stone-200 px-2.5 py-1">{CONDITIONS[listing.condition]}</span>
            <span
              className={`rounded-full px-2.5 py-1 ${sold ? "bg-stone-900 text-white" : "bg-emerald-100 text-emerald-800"}`}
            >
              {sold ? "Sold" : "Available"}
            </span>
          </div>
          <h1 className="mt-3 text-2xl font-bold leading-tight">{listing.title}</h1>
          <p className={`mt-1 text-3xl font-bold ${sold ? "text-stone-400 line-through" : ""}`}>
            {formatPrice(listing.price)}
          </p>
          <p className="mt-1 text-xs text-stone-500">Posted {timeAgo(listing.createdAt)}</p>
        </div>

        <p className="whitespace-pre-line break-words text-sm leading-relaxed text-stone-700">
          {listing.description}
        </p>

        <ContactPanel phone={listing.contactPhone} sold={sold} />

        <p className="rounded-lg bg-stone-100 px-3 py-2 text-xs text-stone-600">
          Meet on campus in a public place, and check the item before you pay.
        </p>
      </div>
    </article>
  );
}

/** The seller's number is public: anyone with the link can call it. */
function ContactPanel({ phone, sold }: { phone: string | null; sold: boolean }) {
  if (sold) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
        <p className="font-medium">SOLD: this item is no longer available</p>
        <p className="mt-1 text-stone-500">
          The seller has marked it sold, so it isn&apos;t on the marketplace any more.{" "}
          <Link href="/" className="underline hover:text-stone-900">
            Browse other listings
          </Link>
        </p>
      </div>
    );
  }
  const e164 = normalizePhone(phone);
  if (!e164) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
        <p className="font-medium">Contact the seller</p>
        <p className="mt-1 text-stone-600">The seller hasn&apos;t added a contact number.</p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
      <p className="font-medium">Contact the seller</p>
      <p className="mt-2 text-xl font-semibold tabular-nums">{formatIndian(e164)}</p>
      <div className="mt-3">
        <a href={`tel:${e164}`} className="btn-primary">
          Call seller
        </a>
      </div>
    </div>
  );
}

/** "+919876543210" -> "+91 98765 43210". */
function formatIndian(e164: string) {
  const digits = e164.replace(/\D/g, "").slice(-10);
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

function DetailSkeleton() {
  return (
    <div className="mt-4 grid gap-8 md:grid-cols-[3fr_2fr]" aria-busy="true" aria-label="Loading listing">
      <div className="aspect-[4/3] animate-pulse rounded-2xl bg-stone-200/60" />
      <div className="space-y-3">
        <div className="h-5 w-40 animate-pulse rounded bg-stone-200/60" />
        <div className="h-7 w-3/4 animate-pulse rounded bg-stone-200/60" />
        <div className="h-8 w-28 animate-pulse rounded bg-stone-200/60" />
        <div className="h-24 animate-pulse rounded bg-stone-200/60" />
      </div>
    </div>
  );
}
