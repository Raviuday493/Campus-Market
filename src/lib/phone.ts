// Safe to import from client components.

/**
 * Normalises a phone number to E.164 (`+919876543210`), or returns null if it
 * isn't a plausible number. Numbers without a country code are treated as
 * Indian mobiles: 10 digits starting 6-9, optionally written with a leading 0
 * or 91.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+") || digits.startsWith("00")) {
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.startsWith("91")) return isIndianMobile(digits.slice(2)) ? `+${digits}` : null;
    return digits.length >= 8 && digits.length <= 15 && digits[0] !== "0" ? `+${digits}` : null;
  }
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return isIndianMobile(digits) ? `+91${digits}` : null;
}

function isIndianMobile(d: string) {
  return /^[6-9]\d{9}$/.test(d);
}

/** The wa.me link for a stored number, or null if it can't be made valid. */
export function whatsappLink(phone: string | null | undefined, message: string) {
  const e164 = normalizePhone(phone);
  return e164 ? `https://wa.me/${e164.slice(1)}?text=${encodeURIComponent(message)}` : null;
}
