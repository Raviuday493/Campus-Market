export async function register() {
  // The startup checks use Node.js APIs, so load them only on that runtime.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
