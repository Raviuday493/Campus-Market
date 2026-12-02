// Runs once when the Node.js server starts (see instrumentation.ts).
import { configProblems } from "./lib/config";

const problems = configProblems();
if (problems.length > 0) {
  const message = `Campus Marketplace configuration problems:\n- ${problems.join("\n- ")}`;
  if (process.env.NODE_ENV === "production") {
    // Refuse to serve real users with an unsafe or broken configuration.
    console.error(`${message}\nRefusing to start.`);
    process.exit(1);
  }
  console.warn(`${message}\n(Allowed in development.)`);
}
