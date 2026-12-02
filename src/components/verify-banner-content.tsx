"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function VerifyBannerContent() {
  // The verify page already says all this.
  if (usePathname() === "/verify-email") return null;
  return (
    <div className="border-t border-amber-200 bg-amber-50">
      <p className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm text-amber-900">
        <span>Verify your campus email to post listings and contact sellers.</span>
        <Link href="/verify-email" className="font-semibold underline underline-offset-2">
          Verify now
        </Link>
      </p>
    </div>
  );
}
