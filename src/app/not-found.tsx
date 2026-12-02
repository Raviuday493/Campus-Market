import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <p className="text-sm font-semibold text-amber-600">404</p>
      <h1 className="mt-2 text-2xl font-bold">We couldn&apos;t find that</h1>
      <p className="mt-2 text-stone-600">
        This page doesn&apos;t exist. If it was a listing, it may have been sold and removed by its seller.
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Link href="/" className="btn-primary">
          Browse listings
        </Link>
        <Link href="/sell" className="btn-secondary">
          Sell something
        </Link>
      </div>
    </div>
  );
}
