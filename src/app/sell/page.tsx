import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createListing } from "@/app/actions/listings";
import { ListingForm } from "@/components/listing-form";
import { requireVerifiedUser } from "@/lib/auth";
import { db } from "@/lib/db";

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
  const user = await requireVerifiedUser("/sell");
  const { phone } = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { phone: true } });
  return (
    <>
      {!phone && (
        <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Buyers can reach you faster on WhatsApp.{" "}
          <Link href="/account" className="font-medium underline">
            Add your number and name
          </Link>{" "}
          to your profile.
        </p>
      )}
      <ListingForm
        action={createListing}
        submitLabel="Post listing"
        contact={{
          // Starts from the verified BITS email and the profile phone; the seller can change both.
          phone: phone ?? "",
          email: user.email,
          preferred: phone ? "WHATSAPP" : "EMAIL",
          visibility: "AFTER_ACCEPT",
          others: [],
        }}
      />
    </>
  );
}
