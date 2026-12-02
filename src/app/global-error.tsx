"use client";

import "./globals.css";

// Last resort when the root layout itself fails (for example, the database is down
// while rendering the header). It replaces the whole document.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-stone-50 p-6 font-sans text-stone-900">
        <div role="alert" className="max-w-md text-center">
          <p className="mx-auto mb-4 grid h-10 w-10 place-items-center rounded-lg bg-amber-500 text-sm font-bold">CM</p>
          <h1 className="text-2xl font-bold">Campus Marketplace is having trouble</h1>
          <p className="mt-2 text-stone-600">Please try again in a moment.</p>
          <button type="button" onClick={reset} className="btn-primary mt-6">
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
