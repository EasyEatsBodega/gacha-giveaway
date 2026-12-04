// Runs once when the server boots: refuse to start with a bad configuration.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { loadEnv } = await import("./server/env");
    loadEnv();
  }
}
