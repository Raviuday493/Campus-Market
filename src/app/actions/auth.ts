"use server";

import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { isCampusEmail } from "@/lib/config";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { normalizePhone } from "@/lib/phone";
import { limitByIp, reset, waitMessage } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/safe-next";
import { createSession, deleteSession, revokeAllSessions } from "@/lib/session";
import { issueVerificationCode } from "@/lib/verification";

export type FormState = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: Record<string, string>;
} | undefined;

const BCRYPT_COST = 12;

/** Where to send someone who still has to verify, keeping their destination. */
function verifyPath(next: string, extra = "") {
  const params = new URLSearchParams();
  if (next !== "/") params.set("next", next);
  if (extra) params.set("sent", extra);
  const qs = params.toString();
  return qs ? `/verify-email?${qs}` : "/verify-email";
}

/** Rate-limit key for an email, so counters don't store addresses. */
function accountKey(email: string) {
  return createHash("sha256").update(email).digest("base64url").slice(0, 22);
}

// A real bcrypt hash to compare against when the email has no account, so
// both cases take the same time and don't reveal which emails are registered.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= bcrypt.hash("no-such-account", BCRYPT_COST));

const signupSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(60, "Keep your name under 60 characters"),
  email: z
    .email("Enter a valid email address")
    .trim()
    .toLowerCase()
    .refine(isCampusEmail, "Use your campus email address"),
  password: z
    .string()
    .min(8, "Use at least 8 characters")
    .refine((p) => Buffer.byteLength(p) <= 72, "Use at most 72 characters"),
  phone: z
    .string()
    .trim()
    .refine((p) => p === "" || normalizePhone(p) !== null, "Enter a 10-digit mobile number, or + and a country code")
    .optional(),
  hostel: z.string().trim().max(40, "Keep this under 40 characters").optional(),
});

export async function signup(_: FormState, formData: FormData): Promise<FormState> {
  const raw = {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
    phone: String(formData.get("phone") ?? ""),
    hostel: String(formData.get("hostel") ?? ""),
  };
  // Echo back what the user typed, except the password.
  const values = { name: raw.name, email: raw.email, phone: raw.phone, hostel: raw.hostel };

  const limited = await limitByIp("signup:ip");
  if (!limited.ok) {
    return { error: `Too many sign-ups from your network. Try again in ${waitMessage(limited.retryAfter)}.`, values };
  }

  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors, values };
  }

  const { name, email, password, phone, hostel } = parsed.data;
  const taken = { fieldErrors: { email: ["An account with this email already exists. Log in instead."] }, values };
  const existing = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) return taken;

  let user: { id: string };
  try {
    user = await db.user.create({
      data: {
        name,
        email,
        passwordHash: await bcrypt.hash(password, BCRYPT_COST),
        phone: normalizePhone(phone),
        hostel: hostel || null,
        emailVerified: false,
      },
      select: { id: true },
    });
  } catch (error) {
    // Two sign-ups with the same email at once: the unique index stops the second.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return taken;
    throw error;
  }
  await createSession(user.id);

  const issued = await issueVerificationCode(user.id);
  const next = safeNextPath(formData.get("next"));
  redirect(verifyPath(next, issued.ok ? "" : "failed"));
}

export async function login(_: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");

  const limited = await limitByIp("login:ip", [["login:account", accountKey(email)]]);
  if (!limited.ok) {
    return {
      error: `Too many sign-in attempts. Try again in ${waitMessage(limited.retryAfter)}.`,
      values: { email },
    };
  }

  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true, emailVerified: true },
  });
  const valid = await bcrypt.compare(password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !valid) {
    return { error: "Wrong email or password", values: { email } };
  }

  await reset("login:account", accountKey(email));
  await createSession(user.id);
  const next = safeNextPath(formData.get("next"));
  // Unverified users can still sign in and browse; the verify page explains
  // what they're missing and offers to send a code.
  redirect(user.emailVerified ? next : verifyPath(next));
}

export async function logout() {
  await deleteSession();
  redirect("/");
}

/** Signs the user out on every device, including this one. */
export async function logoutEverywhere() {
  const user = await requireUser();
  await revokeAllSessions(user.id);
  await deleteSession();
  redirect("/login?signedOut=all");
}
