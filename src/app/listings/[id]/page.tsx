import type { Metadata } from "next";
import Image from "next/image";
import type { Listing } from "@/generated/prisma/client";
import { photo } from "@/lib/photo";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListingOwnerActions } from "@/components/listing-owner-actions";
import { getCurrentUser } from "@/lib/auth";
import { type ContactMethodKey, handleLink } from "@/lib/contact";
import { db } from "@/lib/db";
import { CATEGORIES, CONDITIONS, formatPrice, timeAgo } from "@/lib/listing-options";
import { normalizePhone, whatsappLink } from "@/lib/phone";
import { type ListingContact, listingContact } from "@/lib/seller-contact";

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
      // Contact details are decided per viewer in listingContact(), never loaded for display here.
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

async function SellerPanel({ listing }: { listing: Listing & { seller: { id: string; name: string } } }) {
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

  const { access, contact } = await listingContact(listing);

  if (access.kind === "private") {
    return (
      <Notice title="Interested?">This seller keeps their contact details private.</Notice>
    );
  }
  if (access.kind === "after_accept") {
    return (
      <Notice title="Interested?">
        The seller shares contact details after accepting a buyer&apos;s request.
      </Notice>
    );
  }
  if (access.kind === "sign_in") {
    return (
      <Notice title="Interested?" body={`Log in with your campus email to contact ${seller.name}.`}>
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="btn-primary mt-3">
          Log in to contact
        </Link>
      </Notice>
    );
  }
  if (access.kind === "verify") {
    return (
      <Notice title="Interested?" body="Verify your campus email to see the seller's contact details.">
        <Link href={`/verify-email?next=${encodeURIComponent(next)}`} className="btn-primary mt-3">
          Verify email
        </Link>
      </Notice>
    );
  }
  if (!contact) return null;
  return <ContactOptions sellerName={seller.name} title={listing.title} contact={contact} />;
}

function Notice({ title, body, children }: { title: string; body?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
      <p className="font-medium">{title}</p>
      {body && <p className="mt-1 text-stone-600">{body}</p>}
      {children}
    </div>
  );
}

type Option = { key: string; method: ContactMethodKey; label: string; href?: string };

/** Only the contact methods the seller actually filled in, preferred one first. */
function contactOptions(sellerName: string, title: string, contact: ListingContact): Option[] {
  const message = `Hi ${sellerName}, I'm interested in "${title}" on Campus Marketplace. Is it still available?`;
  const options: Option[] = [];
  const phone = normalizePhone(contact.phone);
  if (phone) {
    options.push({ key: "PHONE", method: "PHONE", label: "Call", href: `tel:${phone}` });
    const whatsapp = whatsappLink(phone, message);
    if (whatsapp) options.push({ key: "WHATSAPP", method: "WHATSAPP", label: "WhatsApp", href: whatsapp });
  }
  if (contact.email) {
    options.push({
      key: "EMAIL",
      method: "EMAIL",
      label: "Email",
      href: `mailto:${contact.email}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}`,
    });
  }
  for (const other of contact.others) {
    const href = handleLink(other);
    if (other.kind === "TELEGRAM") {
      options.push({ key: `t-${other.handle}`, method: "TELEGRAM", label: `Telegram @${other.handle}`, href: href ?? undefined });
    } else if (other.kind === "INSTAGRAM") {
      options.push({ key: `i-${other.handle}`, method: "OTHER", label: `Instagram @${other.handle}`, href: href ?? undefined });
    } else {
      // Free text is shown as plain text only, never turned into a link.
      options.push({ key: `o-${other.handle}`, method: "OTHER", label: `Other: ${other.handle}` });
    }
  }
  const rank = (o: Option) => (o.method === contact.preferred ? 0 : 1);
  return options.sort((a, b) => rank(a) - rank(b));
}

function ContactOptions({ sellerName, title, contact }: { sellerName: string; title: string; contact: ListingContact }) {
  const options = contactOptions(sellerName, title, contact);
  if (options.length === 0) {
    return <Notice title={`Contact ${sellerName}`}>The seller hasn&apos;t added a contact method yet.</Notice>;
  }
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 text-sm">
      <p className="font-medium">Contact {sellerName}</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {options.map((option) => {
          const preferred = option.method === contact.preferred;
          const className = preferred ? "btn-primary" : "btn-secondary";
          const badge = preferred ? <span className="ml-1 text-xs opacity-80">(preferred)</span> : null;
          if (!option.href) {
            return (
              <li key={option.key} className="rounded-lg border border-stone-300 px-3 py-2">
                {option.label}
                {badge}
              </li>
            );
          }
          const external = option.href.startsWith("https://");
          return (
            <li key={option.key}>
              <a
                href={option.href}
                className={className}
                {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              >
                {option.label}
                {badge}
              </a>
            </li>
          );
        })}
      </ul>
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
