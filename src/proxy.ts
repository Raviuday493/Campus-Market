import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, verifySession } from "@/lib/session-token";

const LISTING_PAGE = /^\/listings\/([^/]+)$/;

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // A listing page streams, so by the time the page itself finds the listing
  // missing, a 200 has been sent. Checking here gives a real 404.
  const listing = LISTING_PAGE.exec(pathname);
  if (listing) {
    const id = decodeURIComponent(listing[1]);
    const exists =
      /^[a-z0-9]{10,40}$/.test(id) &&
      (await db.listing.findUnique({ where: { id }, select: { id: true } })) !== null;
    // Rewriting to a path with no route renders app/not-found.tsx with status 404.
    return exists ? NextResponse.next() : NextResponse.rewrite(new URL("/_listing-not-found", request.url));
  }

  // Optimistic check only: pages and actions verify the session in the database.
  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

// Server Action POSTs (which carry photo uploads) skip the proxy, so their
// bodies aren't buffered here; every action calls requireUser() itself.
// Client-side navigations (rsc) and prefetches skip the listing check: the
// page shows its not-found UI for those, and status codes don't apply.
export const config = {
  matcher: [
    { source: "/sell", missing: [{ type: "header", key: "next-action" }] },
    { source: "/my-listings", missing: [{ type: "header", key: "next-action" }] },
    { source: "/listings/:id/edit", missing: [{ type: "header", key: "next-action" }] },
    { source: "/verify-email", missing: [{ type: "header", key: "next-action" }] },
    { source: "/account", missing: [{ type: "header", key: "next-action" }] },
    {
      source: "/listings/:id",
      missing: [
        { type: "header", key: "next-action" },
        { type: "header", key: "rsc" },
        { type: "header", key: "next-router-prefetch" },
      ],
    },
  ],
};
