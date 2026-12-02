"use client";

import Link from "next/link";

// Shown inside the normal layout when a page fails to render.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md py-16 text-center">
      <p className="text-sm font-semibold text-amber-600">Something went wrong</p>
      <h1 className="mt-2 text-2xl font-bold">This page couldn&apos;t load</h1>
      <p className="mt-2 text-stone-600">
        It&apos;s probably a temporary problem on our side. Try again in a moment.
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <button type="button" onClick={reset} className="btn-primary">
          Try again
        </button>
        <Link href="/" className="btn-secondary">
          Go to listings
        </Link>
      </div>
    </div>
  );
}
