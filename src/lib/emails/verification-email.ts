import "server-only";
import type { EmailMessage } from "../email";

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function verificationEmail({
  to,
  name,
  code,
  minutes,
}: {
  to: string;
  /** Empty for someone who doesn't have an account yet. */
  name: string;
  code: string;
  minutes: number;
}): EmailMessage {
  const heading = "Your verification code";
  const intro = "enter this code on Campus Marketplace to continue:";
  const ignore = "If you didn't try to sign in to Campus Marketplace, you can ignore this email. Nobody can get in without this code.";
  const first = escapeHtml(name.split(" ")[0] || "there");
  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#f7f7f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c1c1a;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7f5;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:1px solid #e7e5e4;border-radius:16px;">
        <tr><td style="padding:24px 28px 0;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td style="background:#f59e0b;border-radius:6px;width:28px;height:28px;text-align:center;font-weight:700;font-size:13px;color:#0c0a09;">CM</td>
            <td style="padding-left:8px;font-weight:600;font-size:15px;">Campus Marketplace</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:24px 28px 8px;">
          <h1 style="margin:0 0 12px;font-size:20px;">${heading}</h1>
          <p style="margin:0;font-size:14px;line-height:1.6;color:#44403c;">Hi ${first}, ${intro}</p>
        </td></tr>
        <tr><td align="center" style="padding:16px 28px;">
          <div style="display:inline-block;background:#1c1917;color:#ffffff;border-radius:12px;padding:14px 22px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:8px;">${code}</div>
        </td></tr>
        <tr><td style="padding:8px 28px 28px;">
          <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#57534e;">The code expires in ${minutes} minutes. Don't share it with anyone — Campus Marketplace will never ask you for it.</p>
          <p style="margin:0;font-size:13px;line-height:1.6;color:#78716c;">${ignore}</p>
        </td></tr>
      </table>
      <p style="margin:16px 0 0;font-size:12px;color:#a8a29e;">Buy and sell with students on your campus.</p>
    </td></tr>
  </table>
</body>
</html>`;
  const text = `Hi ${name.split(" ")[0] || "there"},

Your Campus Marketplace verification code is: ${code}

It expires in ${minutes} minutes. Don't share it with anyone.

${ignore}`;
  // The code stays out of the subject, which shows in notification previews and inbox lists.
  const subject = "Your Campus Marketplace verification code";
  return { to, subject, html, text };
}
