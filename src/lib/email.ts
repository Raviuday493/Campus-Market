import "server-only";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

export type SendResult =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "provider_error" | "network_error" };

const RESEND_API = "https://api.resend.com";

/**
 * Tests point this at a local mock of the Resend API. Only loopback URLs are
 * accepted, so a misconfigured server can't send codes to a third party.
 */
function apiBase(): string | null {
  const override = process.env.RESEND_API_BASE_URL;
  if (!override) return RESEND_API;
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override) ? override : null;
}

/** Sends one email through Resend. Never logs the message body. */
export async function sendEmail(message: EmailMessage): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    console.warn("[email] Not sent: RESEND_API_KEY and EMAIL_FROM must both be set.");
    return { ok: false, reason: "not_configured" };
  }
  const base = apiBase();
  if (!base) {
    console.error("[email] Not sent: RESEND_API_BASE_URL may only point at a local test server.");
    return { ok: false, reason: "not_configured" };
  }

  try {
    const res = await fetch(`${base}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // Resend's error body describes the failure (bad key, unverified domain…),
      // never the email content, so it's safe to log.
      const detail = await res.text().catch(() => "");
      console.error(`[email] Resend rejected the message: HTTP ${res.status} ${detail.slice(0, 300)}`);
      return { ok: false, reason: "provider_error" };
    }
    return { ok: true };
  } catch (error) {
    console.error(`[email] Could not reach Resend: ${(error as Error).name}`);
    return { ok: false, reason: "network_error" };
  }
}
