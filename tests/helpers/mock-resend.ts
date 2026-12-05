// A stand-in for the Resend API, so tests can read the emails the app sends.
import http from "node:http";
import type { AddressInfo } from "node:net";

export type SentEmail = {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  authorization: string | undefined;
};

export async function startMockResend() {
  const emails: SentEmail[] = [];
  /** Every email ever received; unlike `emails`, tests never clear it. */
  const history: SentEmail[] = [];
  let failuresLeft = 0;

  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.method !== "POST" || req.url !== "/emails") {
        res.writeHead(404).end();
        return;
      }
      if (failuresLeft > 0) {
        failuresLeft--;
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ statusCode: 500, name: "internal_server_error", message: "mock failure" }));
        return;
      }
      const email = { ...JSON.parse(body), authorization: req.headers.authorization };
      emails.push(email);
      history.push(email);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `mock-${emails.length}` }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    emails,
    history,
    /** Make the next `n` sends fail with HTTP 500. */
    failNext(n = 1) {
      failuresLeft = n;
    },
    sentTo(address: string) {
      return emails.filter((e) => e.to.includes(address));
    },
    /** The code from the newest email to `address`. */
    latestCode(address: string) {
      // Not `this.sentTo`: tests pass this function around on its own.
      const mine = emails.filter((e) => e.to.includes(address));
      const match = mine.at(-1)?.text.match(/\b(\d{6})\b/);
      if (!match) throw new Error(`No code emailed to ${address}`);
      return match[1];
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
