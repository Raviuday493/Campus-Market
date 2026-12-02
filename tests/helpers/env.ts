// Import this first in every test file. It points the app at a dedicated test
// database so tests never read or write the development data.
import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function testDatabaseUrl(url: string | undefined) {
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env)");
  const u = new URL(url);
  const name = u.pathname.replace(/^\//, "");
  u.pathname = `/${name.endsWith("_test") ? name : `${name}_test`}`;
  return u.toString();
}

if (!process.env.TEST_ENV_READY) {
  process.env.DEV_DATABASE_URL = process.env.DATABASE_URL;
  process.env.DATABASE_URL = testDatabaseUrl(process.env.DATABASE_URL);
  // Photos saved by tests never go to the real uploads folder.
  process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cm-test-uploads-"));
  process.env.TEST_ENV_READY = "1";
}

export const TEST_DATABASE_URL = process.env.DATABASE_URL!;
export const CAMPUS_DOMAIN =
  (process.env.ALLOWED_EMAIL_DOMAINS ?? "").split(",")[0]?.trim() || "example.edu";

export function assertTestDatabase() {
  const name = new URL(TEST_DATABASE_URL).pathname;
  if (!name.endsWith("_test")) throw new Error(`Refusing to run against ${name}`);
}
