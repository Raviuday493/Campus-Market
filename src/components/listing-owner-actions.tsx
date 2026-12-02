"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteListing, setListingSold } from "@/app/actions/listings";

/**
 * Mark sold/available, edit and (optionally) delete. Failures, such as the
 * listing having been deleted in another tab, show a message instead of
 * breaking the page.
 */
export function ListingOwnerActions({
  id,
  sold,
  title,
  showDelete = true,
  size = "md",
}: {
  id: string;
  sold: boolean;
  title: string;
  showDelete?: boolean;
  size?: "sm" | "md";
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const small = size === "sm" ? "px-3 py-1.5 text-xs" : "";

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setError(result.error ?? "Something went wrong. Please try again.");
      } catch {
        setError("Couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={`${sold ? "btn-secondary" : "btn-primary"} ${small}`}
          disabled={pending}
          aria-label={`${sold ? "Mark as available" : "Mark as sold"}: ${title}`}
          onClick={() => run(() => setListingSold(id, !sold))}
        >
          {pending ? "Saving…" : sold ? "Mark as available" : "Mark as sold"}
        </button>
        <Link href={`/listings/${id}/edit`} className={`btn-secondary ${small}`} aria-label={`Edit: ${title}`}>
          Edit
        </Link>
        {showDelete && (
          <button
            type="button"
            className={`btn-secondary text-red-600 ${small}`}
            disabled={pending}
            aria-label={`Delete: ${title}`}
            onClick={() => {
              if (confirm("Delete this listing? This can't be undone.")) run(() => deleteListing(id));
            }}
          >
            Delete
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
