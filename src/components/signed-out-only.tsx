import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { safeNextPath } from "@/lib/safe-next";

/**
 * Renders its children (a login or sign-up form) only for signed-out
 * visitors. Signed-in students are sent on to where they were going. Uses the
 * database session, so a revoked cookie still sees the form.
 */
export async function SignedOutOnly({
  searchParams,
  children,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (user) {
    const next = safeNextPath((await searchParams).next);
    redirect(user.emailVerified ? next : `/verify-email${next !== "/" ? `?next=${encodeURIComponent(next)}` : ""}`);
  }
  return children;
}
