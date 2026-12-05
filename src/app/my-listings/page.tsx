import type { Metadata } from "next";
import Link from "next/link";
import { DeviceListings } from "@/components/device-listings";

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
      <p className="text-sm text-stone-600">
        Listings you posted from this browser. Open one to edit it, mark it sold or delete it. There are no accounts,
        so if you clear this browser&apos;s data, keep your private link somewhere safe.
      </p>
      <DeviceListings />
    </div>
  );
}
