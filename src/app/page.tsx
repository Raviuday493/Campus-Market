import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { EmailSignIn } from "@/components/auth-forms";
import { CategoryIcon } from "@/components/category-icon";
import { CARD_SELECT, ListingCard, ListingGridSkeleton } from "@/components/listing-card";
import { getCurrentUser } from "@/lib/auth";
import { allowedDomains } from "@/lib/config";
import { db } from "@/lib/db";
import { CATEGORIES, escapeLike, isCategory, type CategoryKey } from "@/lib/listing-options";
import type { Prisma } from "@/generated/prisma/client";

type SearchParams = PageProps<"/">["searchParams"];

const MAX_RESULTS = 60;

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <div className="space-y-8">
      <Suspense fallback={<SearchHero />}>
        <HeroForViewer searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={<CategoryNav />}>
        <CategoryNavWithParams searchParams={searchParams} />
      </Suspense>

      <Suspense fallback={<ListingGridSkeleton />}>
        <Results searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function readFilters(searchParams: SearchParams) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const category = isCategory(sp.category) ? sp.category : undefined;
  return { q, category };
}

function href({ q, category }: { q?: string; category?: string }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (category) params.set("category", category);
  const s = params.toString();
  return s ? `/?${s}` : "/";
}

/** Signed-in students get the search hero; everyone else is welcomed with the email sign-in. */
async function HeroForViewer({ searchParams }: { searchParams: SearchParams }) {
  const [user, { q, category }] = await Promise.all([getCurrentUser(), readFilters(searchParams)]);
  return user ? <SearchHero q={q} category={category} /> : <WelcomeHero q={q} category={category} />;
}

function HeroShell({ children }: { children: React.ReactNode }) {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-stone-900 px-5 py-8 text-white sm:px-10 sm:py-12">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-amber-500/20 blur-2xl"
      />
      {children}
    </section>
  );
}

function Tagline({ heading }: { heading: boolean }) {
  const Title = heading ? "h1" : "p";
  return (
    <>
      <p className="text-sm font-medium text-amber-400">For students, by students</p>
      <Title className="mt-2 max-w-xl text-3xl font-bold leading-tight sm:text-4xl">Buy and sell on campus</Title>
      <p className="mt-2 max-w-xl text-stone-300">
        Textbooks, cycles, lamps, mattresses — find them from students nearby, or list yours in a minute.
      </p>
    </>
  );
}

function SearchHero({ q, category }: { q?: string; category?: string }) {
  return (
    <HeroShell>
      <Tagline heading />
      <SearchBar q={q} category={category} />
    </HeroShell>
  );
}

function WelcomeHero({ q, category }: { q?: string; category?: string }) {
  return (
    <HeroShell>
      <div className="relative grid items-center gap-8 md:grid-cols-[1fr_minmax(0,26rem)]">
        <div className="order-2 md:order-1">
          <Tagline heading={false} />
          <SearchBar q={q} category={category} />
        </div>
        <div className="order-1 rounded-2xl bg-white p-5 text-stone-900 shadow-lg sm:p-6 md:order-2">
          <EmailSignIn domain={allowedDomains()[0]} />
        </div>
      </div>
    </HeroShell>
  );
}

function SearchBar({ q = "", category }: { q?: string; category?: string }) {
  return (
    <Form action="/" role="search" className="mt-6 flex max-w-2xl flex-col gap-2 min-[360px]:flex-row">
      {category && <input type="hidden" name="category" value={category} />}
      <label htmlFor="search" className="sr-only">
        Search listings
      </label>
      <div className="relative min-w-0 flex-1">
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-400"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" strokeLinecap="round" />
        </svg>
        <input
          id="search"
          name="q"
          type="search"
          defaultValue={q}
          maxLength={100}
          placeholder="Search books, cycles, lamps…"
          className="input h-12 pl-10 text-base text-stone-900"
        />
      </div>
      <button className="btn-primary h-12 px-5 text-base">Search</button>
    </Form>
  );
}

async function CategoryNavWithParams({ searchParams }: { searchParams: SearchParams }) {
  const { q, category } = await readFilters(searchParams);
  return <CategoryNav q={q} active={category} />;
}

function CategoryNav({ q = "", active }: { q?: string; active?: CategoryKey }) {
  const items: [CategoryKey | "ALL", string][] = [["ALL", "All"], ...(Object.entries(CATEGORIES) as [CategoryKey, string][])];
  return (
    <nav aria-label="Categories">
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
        {items.map(([key, label]) => {
          const selected = key === "ALL" ? !active : active === key;
          return (
            <li key={key} className="shrink-0">
              <Link
                href={href({ q, category: key === "ALL" ? undefined : key })}
                aria-current={selected ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${
                  selected
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-300 bg-white text-stone-700 hover:border-stone-500"
                }`}
              >
                <CategoryIcon category={key} className="h-4 w-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

async function Results({ searchParams }: { searchParams: SearchParams }) {
  const { q, category } = await readFilters(searchParams);
  const term = escapeLike(q);
  const where: Prisma.ListingWhereInput = {
    status: "ACTIVE",
    ...(category && { category }),
    ...(q && {
      OR: [
        { title: { contains: term, mode: "insensitive" } },
        { description: { contains: term, mode: "insensitive" } },
      ],
    }),
  };
  const listings = await db.listing.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: MAX_RESULTS,
    select: CARD_SELECT,
  });

  const filtered = Boolean(q || category);
  const heading = q
    ? `Results for “${q}”${category ? ` in ${CATEGORIES[category]}` : ""}`
    : category
      ? CATEGORIES[category]
      : "Latest listings";

  return (
    <section aria-labelledby="results-heading" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="results-heading" className="text-xl font-bold">
          {heading}
        </h2>
        <p className="text-sm text-stone-500">
          {listings.length === MAX_RESULTS ? `Newest ${MAX_RESULTS}` : `${listings.length} available`}
          {filtered && (
            <>
              {" · "}
              <Link href="/" className="font-medium text-stone-700 underline underline-offset-2">
                Clear filters
              </Link>
            </>
          )}
        </p>
      </div>

      {listings.length === 0 ? (
        <EmptyState q={q} category={category} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {listings.map((l, i) => (
            <ListingCard key={l.id} listing={l} priority={i < 4} />
          ))}
        </div>
      )}
    </section>
  );
}

function EmptyState({ q, category }: { q: string; category?: CategoryKey }) {
  const filtered = Boolean(q || category);
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-white px-6 py-12 text-center">
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-amber-100 text-amber-700">
        <CategoryIcon category={category ?? "ALL"} className="h-6 w-6" />
      </div>
      <p className="mt-4 font-semibold">
        {filtered ? "Nothing matches that yet" : "No listings yet — be the first!"}
      </p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-stone-500">
        {filtered
          ? "Try a shorter search or another category. New things get listed every day."
          : "Clear out your room: old textbooks, a cycle, a lamp. Someone on campus needs it."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        {filtered && (
          <Link href="/" className="btn-secondary">
            See all listings
          </Link>
        )}
        <Link href="/sell" className="btn-primary">
          Post a listing
        </Link>
      </div>
    </div>
  );
}
