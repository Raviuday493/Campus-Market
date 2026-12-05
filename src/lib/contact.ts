// Safe to import from client components: no database or secrets here.
import { normalizePhone } from "./phone";

export type ContactNumberResult = { ok: true; value: string } | { ok: false; error: string };

/**
 * The seller's contact number, required on every listing. Accepts Indian
 * mobiles in the usual forms (98765 43210, +91 98765 43210, 09876543210) and
 * returns them as +91XXXXXXXXXX for storage. Used by the form and by the server
 * action, so a bypassed form still can't save a bad number.
 */
export function parseContactNumber(raw: string | null | undefined): ContactNumberResult {
  const text = (raw ?? "").trim();
  if (!text) return { ok: false, error: "Enter a contact number so buyers can reach you" };
  const value = normalizePhone(text);
  if (!value) return { ok: false, error: "Enter a valid 10-digit Indian mobile number, like 98765 43210" };
  return { ok: true, value };
}
