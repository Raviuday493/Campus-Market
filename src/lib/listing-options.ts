// Plain labels, safe to import from client components.
export const CATEGORIES = {
  BOOKS: "Books",
  CYCLES: "Cycles",
  ELECTRONICS: "Electronics",
  FURNITURE: "Furniture",
  CLOTHING: "Clothing",
  OTHER: "Other",
} as const;

export const CONDITIONS = {
  NEW: "New",
  LIKE_NEW: "Like new",
  GOOD: "Good",
  FAIR: "Fair",
} as const;

export type CategoryKey = keyof typeof CATEGORIES;
export type ConditionKey = keyof typeof CONDITIONS;

export function isCategory(v: unknown): v is CategoryKey {
  return typeof v === "string" && v in CATEGORIES;
}

export function formatPrice(rupees: number) {
  return rupees === 0 ? "Free" : `₹${rupees.toLocaleString("en-IN")}`;
}

/** "just now", "5 min ago", "3 hours ago", "2 days ago", then a date. */
export function timeAgo(date: Date, now = Date.now()) {
  const s = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} ${d === 1 ? "day" : "days"} ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** Escapes LIKE wildcards so `%` and `_` in a search match themselves. */
export function escapeLike(term: string) {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}
