import type { Metadata } from "next";
import { Suspense } from "react";
import { createListing } from "@/app/actions/listings";
import { ListingForm } from "@/components/listing-form";
import { requireVerifiedUser } from "@/lib/auth";

export const metadata: Metadata = { title: "Sell something" };

export default function SellPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-5 text-2xl font-bold">Sell something</h1>
      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-stone-50" />}>
          <AuthedForm />
        </Suspense>
      </div>
    </div>
  );
}

async function AuthedForm() {
  await requireVerifiedUser("/sell");
  return <ListingForm action={createListing} submitLabel="Post listing" />;
}
