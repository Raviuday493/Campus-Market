import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { UserMenu } from "./user-menu";
import { VerifyBanner } from "./verify-banner";

export function Header() {
  return (
    <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
        <Link href="/" className="flex min-w-0 items-center gap-2" aria-label="Campus Marketplace home">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500 text-sm font-bold text-stone-950">
            CM
          </span>
          <span className="text-[13px] font-semibold leading-tight sm:text-base">
            Campus
            <br className="sm:hidden" /> Marketplace
          </span>
        </Link>
        <nav aria-label="Main" className="ml-auto flex items-center gap-2 text-sm">
          <Link href="/sell" className="btn-primary px-3 sm:px-4">
            <span aria-hidden>+</span>&nbsp;Sell
          </Link>
          <Suspense fallback={<div className="h-9 w-9 rounded-full bg-stone-100" />}>
            <AccountArea />
          </Suspense>
        </nav>
      </div>
      <Suspense>
        <VerifyBanner />
      </Suspense>
    </header>
  );
}

async function AccountArea() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <>
        <Link href="/login" className="btn-secondary px-3 sm:px-4">
          Log in
        </Link>
        <Link href="/signup" className="hidden px-2 py-2 font-medium text-stone-600 hover:text-stone-900 sm:inline">
          Sign up
        </Link>
      </>
    );
  }
  return <UserMenu name={user.name} email={user.email} verified={user.emailVerified} />;
}
