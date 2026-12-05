import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { tokenMatches } from "@/lib/manage-token";

const LISTING_PATH = /^\/listings\/([^/]+)$/;
const MANAGE_PATH = /^\/manage\/([^/]+)\/([^/]+)$/;
const ID = /^[a-z0-9]{10,40}$/;

// Rewriting to a path with no route renders app/not-found.tsx with status 404.
const NOT_FOUND = "/_listing-not-found";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // A page streams, so by the time the page itself finds the listing missing,
  // or the management token wrong, a 200 has already been sent. Checking here
  // gives a real 404. The management check uses the same token test as the actions.
  const listing = LISTING_PATH.exec(pathname);
  if (listing) {
    const id = decodeURIComponent(listing[1]);
    const exists = ID.test(id) && (await db.listing.findUnique({ where: { id }, select: { id: true } })) !== null;
    return exists ? NextResponse.next() : NextResponse.rewrite(new URL(NOT_FOUND, request.url));
  }

  const manage = MANAGE_PATH.exec(pathname);
  if (manage) {
    const id = decodeURIComponent(manage[1]);
    const token = decodeURIComponent(manage[2]);
    const row = ID.test(id)
      ? await db.listing.findUnique({ where: { id }, select: { managementTokenHash: true } })
      : null;
    return row && tokenMatches(token, row.managementTokenHash)
      ? NextResponse.next()
      : NextResponse.rewrite(new URL(NOT_FOUND, request.url));
  }

  return NextResponse.next();
}

// Client-side navigations (rsc) and prefetches skip the check: the page shows
// its not-found UI for those, and status codes don't apply.
export const config = {
  matcher: [
    {
      source: "/listings/:id",
      missing: [
        { type: "header", key: "next-action" },
        { type: "header", key: "rsc" },
        { type: "header", key: "next-router-prefetch" },
      ],
    },
    {
      source: "/manage/:id/:token",
      missing: [
        { type: "header", key: "next-action" },
        { type: "header", key: "rsc" },
        { type: "header", key: "next-router-prefetch" },
      ],
    },
  ],
};
