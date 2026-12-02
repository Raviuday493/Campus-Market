// Starts the production build against the test database, with a mock Resend
// API and a temporary uploads folder. Requires `next build` to have run.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TEST_DATABASE_URL } from "./env";
import { startMockResend } from "./mock-resend";

export async function startApp(port: number, extraEnv: Record<string, string> = {}) {
  const mock = await startMockResend();
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "cm-e2e-uploads-"));
  let log = "";
  const server = spawn(path.join("node_modules", ".bin", "next"), ["start", "-p", String(port)], {
    env: {
      ...process.env,
      DATABASE_URL: TEST_DATABASE_URL,
      RESEND_API_KEY: "re_test_key",
      EMAIL_FROM: "Campus Marketplace <noreply@test.local>",
      RESEND_API_BASE_URL: mock.url,
      UPLOAD_DIR: uploadDir,
      // The tests play the part of one reverse proxy: requests carry the
      // X-Forwarded-For the test sets (or the one Next.js fills in).
      TRUSTED_PROXY_HOPS: "1",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout!.on("data", (d) => (log += d));
  server.stderr!.on("data", (d) => (log += d));
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {}
    if (i > 120 || server.exitCode !== null) throw new Error(`Server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  return {
    url,
    mock,
    uploadDir,
    log: () => log,
    async stop() {
      server.kill();
      await mock.close();
      fs.rmSync(uploadDir, { recursive: true, force: true });
    },
  };
}
