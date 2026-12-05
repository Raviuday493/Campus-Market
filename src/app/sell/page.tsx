import type { Metadata } from "next";
import { createListing } from "@/app/actions/listings";
import { ListingForm } from "@/components/listing-form";

export const metadata: Metadata = { title: "Sell something" };

export default function SellPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-2 text-2xl font-bold">Sell something</h1>
      <p className="mb-5 text-sm text-stone-600">
        No account needed. When you post, you&apos;ll get a private link to edit, mark sold or delete your listing.
      </p>
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <ListingForm action={createListing} submitLabel="Post listing" contactPhone="" />
      </div>
    </div>
  );
}
