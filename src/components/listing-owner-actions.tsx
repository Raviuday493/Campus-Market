"use client";

import { useState, useTransition } from "react";
import { deleteListing, setListingSold } from "@/app/actions/listings";
import { forgetDeviceListing } from "@/lib/device-listings";

/**
 * Mark as Sold / available again, and delete, using the listing's private
 * management token. Each change asks first and reports the result.
 */
export function ListingOwnerActions({
  id,
  token,
  sold,
  title,
}: {
  id: string;
  token: string;
  sold: boolean;
  title: string;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success?: string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setError(result.error ?? "Something went wrong. Please try again.");
        else if (success) setNotice(success);
      } catch {
        setError("Couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  function toggleSold() {
    const question = sold
      ? "Make this listing available again? It will appear on the marketplace."
      : "Mark this as sold? It will be removed from the marketplace, but you can still see it here.";
    if (!confirm(question)) return;
    run(
      () => setListingSold(id, token, !sold),
      sold ? "This listing is available again." : "Your product has been marked as sold.",
    );
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={sold ? "btn-secondary" : "btn-primary"}
          disabled={pending}
          aria-label={`${sold ? "Make available again" : "Mark as Sold"}: ${title}`}
          onClick={toggleSold}
        >
          {pending ? "Saving…" : sold ? "Make available again" : "Mark as Sold"}
        </button>
        <button
          type="button"
          className="btn-secondary text-red-600"
          disabled={pending}
          aria-label={`Delete: ${title}`}
          onClick={() => {
            if (confirm("Delete this listing? This can't be undone.")) {
              // A successful delete redirects, so forget the saved link first.
              forgetDeviceListing(id);
              run(() => deleteListing(id, token));
            }
          }}
        >
          Delete
        </button>
      </div>
      {notice && (
        <p role="status" className="mt-2 text-sm font-medium text-emerald-700">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
