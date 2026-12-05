"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { listingStatuses, type ManagedStatus } from "@/app/actions/listings";
import {
  deviceListingsSnapshot,
  forgetDeviceListing,
  parseDeviceListings,
  subscribeDeviceListings,
} from "@/lib/device-listings";

export function DeviceListings() {
  // Null until mounted: the list lives in this browser only, so the server renders the loading state.
  const raw = useSyncExternalStore(subscribeDeviceListings, deviceListingsSnapshot, () => null);
  const items = raw === null ? null : parseDeviceListings(raw);
  const [statuses, setStatuses] = useState<Record<string, ManagedStatus>>({});

  // Ask the server for each listing's current status (active or sold), using the saved tokens.
  useEffect(() => {
    if (!raw) return;
    const entries = parseDeviceListings(raw).map((i) => ({ id: i.id, token: i.token }));
    if (entries.length === 0) return;
    let cancelled = false;
    listingStatuses(entries)
      .then((results) => {
        if (!cancelled) setStatuses(Object.fromEntries(results.map((r) => [r.id, r])));
      })
      .catch(() => {
        // Statuses are a convenience; the links still work without them.
      });
    return () => {
      cancelled = true;
    };
  }, [raw]);

  if (items === null) {
    return <div className="h-24 animate-pulse rounded-xl bg-stone-100" aria-busy="true" aria-label="Loading" />;
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center">
        <p className="font-semibold">No listings on this device yet</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">
          When you post something, its private management link is saved here automatically.
        </p>
        <Link href="/sell" className="btn-primary mt-5">
          Post a listing
        </Link>
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {items.map((item) => {
        const status = statuses[item.id];
        return (
          <li
            key={item.id}
            className="flex flex-col gap-3 rounded-xl border border-stone-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate font-medium">{item.title}</p>
              <StatusLine status={status} />
            </div>
            <div className="flex gap-2">
              <Link href={`/manage/${item.id}/${item.token}`} className="btn-primary">
                Manage
              </Link>
              <button
                type="button"
                className="btn-secondary"
                aria-label={`Remove ${item.title} from this device`}
                onClick={() => forgetDeviceListing(item.id)}
              >
                Remove
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function StatusLine({ status }: { status: ManagedStatus | undefined }) {
  if (!status) return <p className="text-xs text-stone-500">Checking status…</p>;
  if (status.status === "MISSING") {
    return <p className="text-xs text-red-600">Removed, or this link no longer matches a listing</p>;
  }
  if (status.status === "SOLD") {
    return (
      <p className="text-xs">
        <span className="rounded-full bg-stone-900 px-2 py-0.5 font-semibold text-white">SOLD</span>
        <span className="ml-2 text-stone-500">
          {status.soldAt ? `Marked sold ${formatDate(status.soldAt)}` : "Marked sold"}
        </span>
      </p>
    );
  }
  return (
    <p className="text-xs">
      <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">Available</span>
    </p>
  );
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}
