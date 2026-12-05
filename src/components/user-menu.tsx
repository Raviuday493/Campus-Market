"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { logout, logoutEverywhere } from "@/app/actions/auth";

export function UserMenu({ name, email, verified }: { name: string; email: string; verified: boolean }) {
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const pathname = usePathname();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const initial = name.trim()[0]?.toUpperCase() ?? "?";
  const firstName = name.trim().split(/\s+/)[0];

  // Close after navigating somewhere else.
  if (open && openedAt !== pathname) setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "block w-full rounded-md px-3 py-2 text-left text-sm text-stone-700 hover:bg-stone-100";

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${name}${verified ? "" : " (email not verified)"}`}
        onClick={() => {
          setOpenedAt(pathname);
          setOpen((o) => !o);
        }}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-1 hover:bg-stone-100 sm:pr-3"
      >
        <span className="relative grid h-8 w-8 place-items-center rounded-full bg-stone-900 text-sm font-semibold text-white">
          {initial}
          {!verified && (
            <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-amber-500" />
          )}
        </span>
        <span className="hidden max-w-[10rem] truncate font-medium sm:inline">{firstName}</span>
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 mt-2 w-64 rounded-xl border border-stone-200 bg-white p-2 shadow-lg"
        >
          <div className="border-b border-stone-100 px-3 pb-2 pt-1">
            <p className="truncate text-sm font-semibold">{name}</p>
            <p className="truncate text-xs text-stone-500">{email}</p>
          </div>
          <div className="py-1">
            {!verified && (
              <Link href="/verify-email" className={`${item} font-medium text-amber-800`}>
                Verify your email
              </Link>
            )}
            <Link href="/account" className={item}>
              Your profile
            </Link>
            <Link href="/my-listings" className={item}>
              My listings
            </Link>
            <Link href="/sell" className={item}>
              Sell something
            </Link>
          </div>
          <div className="border-t border-stone-100 pt-1">
            <form action={logout}>
              <button className={item}>Log out</button>
            </form>
            <form action={logoutEverywhere}>
              <button className={`${item} text-stone-500`}>Log out of all devices</button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
