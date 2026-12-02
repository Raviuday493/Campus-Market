import type { Metadata } from "next";
import Image from "next/image";
import { photo } from "@/lib/photo";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListingOwnerActions } from "@/components/listing-owner-actions";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS, formatPrice, timeAgo } from "@/lib/listing-options";
import { whatsappLink } from "@/lib/phone";
import { getSellerContact } from "@/lib/seller-contact";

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
  const listing = await db.listing.findUnique({
    where: { id },
    include: {
      // Contact details are loaded separately, only for verified viewers.
      seller: { select: { id: true, name: true } },
    },
  });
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
          <p className="mt-1 text-xs text-stone-500">
            Posted {timeAgo(listing.createdAt)} by {listing.seller.name}
          </p>
        </div>

        <p className="whitespace-pre-line break-words text-sm leading-relaxed text-stone-700">
          {listing.description}
        </p>

        <Suspense fallback={<div className="h-32 animate-pulse rounded-xl bg-stone-100" />}>
          <SellerPanel listing={listing} />
        </Suspense>

        <p className="rounded-lg bg-stone-100 px-3 py-2 text-xs text-stone-600">
          Meet on campus in a public place, and check the item before you pay.
        </p>
      </div>
    </article>
  );
}

async function SellerPanel({
  listing,
}: {
  listing: { id: string; title: string; status: "ACTIVE" | "SOLD"; seller: { id: string; name: string } };
}) {
  const user = await getCurrentUser();
  const { seller } = listing;
  const next = `/listings/${listing.id}`;
  const sold = listing.status === "SOLD";

  if (user?.id === seller.id) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-4">
        <p className="mb-3 text-sm font-medium">This is your listing</p>
        <ListingOwnerActions id={listing.id} sold={sold} title={listing.title} />
      </div>
    );
  }

  if (sold) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
        <p className="font-medium">This item has been sold</p>
        <p className="mt-1 text-stone-500">
          <Link href="/" className="underline hover:text-stone-900">
            Browse other listings
          </Link>
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
        <p className="font-medium">Interested?</p>
        <p className="mt-1 text-stone-500">Log in with your campus email to contact {seller.name}.</p>
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="btn-primary mt-3">
          Log in to contact
        </Link>
      </div>
    );
  }

  if (!user.emailVerified) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <p className="font-medium">Interested?</p>
        <p className="mt-1 text-stone-600">
          Verify your campus email to see the seller&apos;s contact details.
        </p>
        <Link href={`/verify-email?next=${encodeURIComponent(next)}`} className="btn-primary mt-3">
          Verify email
        </Link>
      </div>
    );
  }

  const contact = await getSellerContact(listing.id);
  if (!contact) return null;

  const message = `Hi ${seller.name}, I'm interested in "${listing.title}" on Campus Marketplace. Is it still available?`;
  const whatsapp = whatsappLink(contact.phone, message);

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
      <p className="font-medium">Contact {seller.name}</p>
      {contact.hostel && <p className="text-stone-500">{contact.hostel}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {whatsapp && (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="btn-primary">
            WhatsApp
          </a>
        )}
        <a
          href={`mailto:${contact.email}?subject=${encodeURIComponent(listing.title)}&body=${encodeURIComponent(message)}`}
          className={whatsapp ? "btn-secondary" : "btn-primary"}
        >
          Email
        </a>
      </div>
    </div>
  );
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
