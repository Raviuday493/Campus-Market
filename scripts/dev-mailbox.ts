// A local inbox for development: it accepts the app's emails in place of
// Resend and shows them at http://localhost:3025. Nothing leaves your
// computer. Start it with `npm run mailbox`; the app uses it when
// .env.development.local points RESEND_API_BASE_URL at it.
import http from "node:http";

const PORT = Number(process.env.MAILBOX_PORT ?? 3025);
type Mail = { to: string[]; subject: string; text: string; at: Date };
const inbox: Mail[] = [];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page() {
  const items = inbox
    .slice()
    .reverse()
    .map((m) => {
      const code = m.text.match(/\b(\d{6})\b/)?.[1];
      return `<article><header><strong>${esc(m.subject)}</strong><span>to ${esc(m.to.join(", "))} · ${m.at.toLocaleTimeString()}</span></header>${
        code ? `<p class="code">${code}</p>` : ""
      }<pre>${esc(m.text)}</pre></article>`;
    })
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="3"><title>Dev mailbox (${inbox.length})</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:24px auto;padding:0 16px;background:#f7f7f5;color:#1c1917}
article{background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:16px;margin:12px 0}
header{display:flex;flex-direction:column;gap:2px}header span{color:#78716c;font-size:13px}
.code{font:700 32px ui-monospace,Menlo,monospace;letter-spacing:6px;margin:12px 0}
pre{white-space:pre-wrap;color:#57534e;font-size:13px;margin:0}</style></head>
<body><h1>Dev mailbox</h1><p>Emails the app sends while developing. This page refreshes itself. Newest first.</p>${
    items || "<p><em>No emails yet. Sign up or log in on http://localhost:3000.</em></p>"
  }</body></html>`;
}

http
  .createServer((req, res) => {
    if (req.method === "POST" && req.url === "/emails") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const m = JSON.parse(body);
          inbox.push({ to: m.to ?? [], subject: String(m.subject ?? ""), text: String(m.text ?? ""), at: new Date() });
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `dev-${inbox.length}` }));
        } catch {
          res.writeHead(400).end();
        }
      });
      return;
    }
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
      return;
    }
    res.writeHead(404).end();
  })
  .listen(PORT, "127.0.0.1", () => console.log(`Dev mailbox: http://localhost:${PORT}`));
