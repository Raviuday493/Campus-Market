// Safe to import from client components: no database or secrets here.
import { z } from "zod";
import { normalizePhone } from "./phone";

export const CONTACT_METHODS = {
  PHONE: "Phone call",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
  TELEGRAM: "Telegram",
  OTHER: "Other",
} as const;
export type ContactMethodKey = keyof typeof CONTACT_METHODS;

export const OTHER_KINDS = { TELEGRAM: "Telegram", INSTAGRAM: "Instagram", OTHER: "Other" } as const;
export type OtherKind = keyof typeof OTHER_KINDS;

export const VISIBILITY = {
  AFTER_ACCEPT: {
    label: "Share after I accept a request",
    hint: "Recommended. Buyers see these details only after you accept their request.",
  },
  PUBLIC: {
    label: "Show on my listing",
    hint: "Signed-in, verified BITS students can see these on the listing.",
  },
  CHAT_ONLY: {
    label: "Keep private",
    hint: "Hidden everywhere. Buyers message you inside Campus Marketplace.",
  },
} as const;
export type VisibilityKey = keyof typeof VISIBILITY;

export const MAX_OTHER_CONTACTS = 3;

export type OtherContact = { kind: OtherKind; handle: string };

/** Contact details after validation, ready to store. */
export type ContactInput = {
  phone: string | null;
  email: string | null;
  others: OtherContact[];
  preferred: ContactMethodKey | null;
  visibility: VisibilityKey;
};

export type ContactFormInput = {
  phone: string;
  email: string;
  preferred: string;
  visibility: string;
  kinds: string[];
  handles: string[];
};

export type ContactParse = { ok: true; data: ContactInput } | { ok: false; fieldErrors: Record<string, string[]> };

const emailSchema = z.email("Enter a valid email address, like name@domain.ac.in").max(120);

/** Telegram usernames: 5–32 letters, digits or underscores, starting with a letter. */
const TELEGRAM = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
/** Instagram usernames: up to 30 letters, digits, dots or underscores, no leading, trailing or doubled dots. */
const INSTAGRAM = /^(?!\.)(?!.*\.\.)[A-Za-z0-9._]{1,30}(?<!\.)$/;

/** Returns the handle without a leading @, or an error message. Other handles are free text. */
export function cleanHandle(kind: OtherKind, raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const text = raw.trim().replace(/^@/, "");
  if (kind === "TELEGRAM") {
    return TELEGRAM.test(text)
      ? { ok: true, value: text }
      : { ok: false, error: "Telegram usernames are 5–32 letters, numbers or underscores" };
  }
  if (kind === "INSTAGRAM") {
    return INSTAGRAM.test(text)
      ? { ok: true, value: text }
      : { ok: false, error: "Instagram usernames use letters, numbers, dots and underscores (up to 30)" };
  }
  const cleaned = text.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "");
  if (cleaned.length < 2 || cleaned.length > 60) return { ok: false, error: "Enter 2–60 characters" };
  return { ok: true, value: cleaned };
}

/** Validates everything the seller typed in the Contact details section. */
export function parseContact(input: ContactFormInput): ContactParse {
  const fieldErrors: Record<string, string[]> = {};
  const add = (field: string, message: string) => {
    fieldErrors[field] = [...(fieldErrors[field] ?? []), message];
  };

  let phone: string | null = null;
  if (input.phone.trim()) {
    phone = normalizePhone(input.phone);
    if (!phone) add("phone", "Enter a 10-digit Indian mobile number, like 98765 43210");
  }

  let email: string | null = null;
  if (input.email.trim()) {
    const parsed = emailSchema.safeParse(input.email.trim());
    if (parsed.success) email = parsed.data;
    else add("email", parsed.error.issues[0]?.message ?? "Enter a valid email address");
  }

  const others: OtherContact[] = [];
  let otherCount = 0;
  input.kinds.forEach((kindRaw, i) => {
    const handleRaw = input.handles[i] ?? "";
    if (!handleRaw.trim()) return; // an empty row is simply ignored
    otherCount += 1;
    if (!isKey(OTHER_KINDS, kindRaw)) {
      add("otherHandle", "Choose Telegram, Instagram or Other");
      return;
    }
    const kind = kindRaw as OtherKind;
    const cleaned = cleanHandle(kind, handleRaw);
    if (cleaned.ok) others.push({ kind, handle: cleaned.value });
    else add("otherHandle", cleaned.error);
  });
  if (otherCount > MAX_OTHER_CONTACTS) add("otherHandle", `Add up to ${MAX_OTHER_CONTACTS} other contact methods`);

  if (!isKey(VISIBILITY, input.visibility)) add("contactVisibility", "Choose who can see your contact details");
  const visibility = input.visibility as VisibilityKey;

  const preferred = input.preferred.trim() ? input.preferred : null;
  if (preferred !== null && !isKey(CONTACT_METHODS, preferred)) {
    add("preferredContact", "Choose a contact method from the list");
  }
  const hasAnyContact = phone !== null || email !== null || others.length > 0;
  if (preferred === null && hasAnyContact && !fieldErrors.preferredContact) {
    add("preferredContact", "Choose how buyers should contact you");
  }
  if (preferred === "PHONE" || preferred === "WHATSAPP") {
    if (!phone) add("preferredContact", "Add a phone number to use this option");
  }
  if (preferred === "EMAIL" && !email) add("preferredContact", "Add an email address to use this option");
  if (preferred === "TELEGRAM" && !others.some((o) => o.kind === "TELEGRAM")) {
    add("preferredContact", "Add your Telegram username to use this option");
  }
  if (preferred === "OTHER" && !others.some((o) => o.kind !== "TELEGRAM")) {
    add("preferredContact", "Add an Instagram or other contact to use this option");
  }

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    data: {
      phone,
      email,
      others,
      preferred: preferred as ContactMethodKey | null,
      visibility,
    },
  };
}

function isKey<T extends object>(table: T, key: string): key is Extract<keyof T, string> {
  return Object.hasOwn(table, key);
}

const storedOthers = z
  .array(
    z.object({
      kind: z.enum(Object.keys(OTHER_KINDS) as [OtherKind, ...OtherKind[]]),
      handle: z.string().min(1).max(60),
    }),
  )
  .max(MAX_OTHER_CONTACTS);

/** Reads the stored JSON of other handles, ignoring anything malformed. */
export function readStoredOthers(stored: unknown): OtherContact[] {
  const parsed = storedOthers.safeParse(stored);
  return parsed.success ? parsed.data : [];
}

export type ContactAccess =
  | { kind: "shown" }
  | { kind: "sign_in" }
  | { kind: "verify" }
  | { kind: "after_accept" }
  | { kind: "private" };

/**
 * What a viewer may see of a listing's contact details. The only rule the
 * listing page uses, so it is tested directly. `viewer` is null for visitors
 * who are signed out.
 *
 * AFTER_ACCEPT never shows details yet: buyer purchase requests don't exist,
 * so no request can be accepted. Accepted buyers will be let in here once they do.
 */
export function contactAccess(
  visibility: VisibilityKey,
  viewer: { emailVerified: boolean } | null,
): ContactAccess {
  if (visibility === "CHAT_ONLY") return { kind: "private" };
  if (visibility === "AFTER_ACCEPT") return { kind: "after_accept" };
  if (!viewer) return { kind: "sign_in" };
  if (!viewer.emailVerified) return { kind: "verify" };
  return { kind: "shown" };
}

/** A link for handles we can build one from. Anything else is shown as plain text. */
export function handleLink(item: OtherContact): string | null {
  if (item.kind === "TELEGRAM") return `https://t.me/${encodeURIComponent(item.handle)}`;
  if (item.kind === "INSTAGRAM") return `https://www.instagram.com/${encodeURIComponent(item.handle)}/`;
  return null;
}
