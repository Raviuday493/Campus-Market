import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { db } from "./db";
import { getSessionToken } from "./session";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
};

/**
 * The signed-in user, or null. The session must still exist in the database
 * (logout and "log out everywhere" delete it), and the user is read fresh, so
 * neither revocation nor verification status can be stale. Deduplicated per
 * request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = await getSessionToken();
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { id: token.sid },
    select: {
      userId: true,
      expiresAt: true,
      user: { select: { id: true, name: true, email: true, emailVerified: true } },
    },
  });
  if (!session || session.userId !== token.userId || session.expiresAt <= new Date()) {
    return null;
  }
  return session.user;
});

function withNext(path: string, next?: string) {
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

/** The signed-in user; redirects to /login if there is none. */
export async function requireUser(next?: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(withNext("/login", next));
  return user;
}

/**
 * The signed-in user with a verified email. Redirects to /login or
 * /verify-email otherwise. Use for every action and page that creates or
 * edits listings or reveals seller contact details.
 */
export async function requireVerifiedUser(next?: string): Promise<CurrentUser> {
  const user = await requireUser(next);
  if (!user.emailVerified) redirect(withNext("/verify-email", next));
  return user;
}
