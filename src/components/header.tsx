import Link from "next/link";
import { ThemeToggle } from "./theme-toggle";

export function Header() {
  return (
    <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
        <Link href="/" className="flex min-w-0 items-center gap-2" aria-label="Campus Marketplace home">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500 text-sm font-bold text-ink">
            CM
          </span>
          <span className="text-[13px] font-semibold leading-tight sm:text-base">
            Campus
            <br className="sm:hidden" /> Marketplace
          </span>
        </Link>
        <nav aria-label="Main" className="ml-auto flex items-center gap-2 text-sm">
          <Link href="/my-listings" className="btn-secondary px-3 sm:px-4">
            My listings
          </Link>
          <Link href="/sell" className="btn-primary px-3 sm:px-4">
            <span aria-hidden>+</span>&nbsp;Sell
          </Link>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
