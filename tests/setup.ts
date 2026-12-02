// Creates the test database if needed and applies all migrations to it.
// Run by `npm test`; never touches the development database.
import { execSync } from "node:child_process";
import { TEST_DATABASE_URL, assertTestDatabase } from "./helpers/env";

assertTestDatabase();
const admin = new URL(TEST_DATABASE_URL);
const dbName = admin.pathname.slice(1);
admin.pathname = "/postgres";
admin.search = "";

try {
  execSync(`npx prisma db execute --url "${admin}" --stdin`, {
    input: `CREATE DATABASE "${dbName}"`,
    stdio: ["pipe", "ignore", "pipe"],
  });
  console.log(`Created database ${dbName}`);
} catch (error) {
  const msg = String((error as { stderr?: Buffer }).stderr ?? error);
  if (!msg.includes("already exists")) throw error;
}
execSync("npx prisma migrate deploy", {
  env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  stdio: ["ignore", "ignore", "inherit"],
});
console.log(`Test database ${dbName} is migrated`);
