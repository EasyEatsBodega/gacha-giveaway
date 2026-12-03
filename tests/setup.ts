import { afterAll, beforeEach, vi } from "vitest";
import { TEST_ENV } from "./test-env";

Object.assign(process.env, TEST_ENV);

// Session is backed by Next's request-scoped cookies(); tests drive it directly instead.
vi.mock("@/server/session", async () => {
  const { sessionState } = await import("./helpers/session");
  return {
    SESSION_TTL_SECONDS: 3600,
    getSession: async () => ({
      get address() {
        return sessionState.address ?? undefined;
      },
      set address(v) {
        sessionState.address = v ?? null;
      },
      signedInAt: undefined,
      save: async () => {},
      destroy: () => {
        sessionState.address = null;
      },
    }),
    getSessionAddress: async () => sessionState.address,
  };
});

beforeEach(async () => {
  const { db } = await import("@/server/db");
  const { sessionState } = await import("./helpers/session");
  const { setChainServices } = await import("@/server/verification");
  const { setPublicClient } = await import("@/server/chain/client");
  sessionState.address = null;
  setChainServices(undefined);
  setPublicClient(undefined);
  const tables = [
    "Winner", "Draw", "Purchase", "WalletScan", "Entry", "PackTier", "Giveaway",
    "Deposit", "AuditLog", "Nonce", "RateLimit",
  ];
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} CASCADE`);
});

afterAll(async () => {
  const { db } = await import("@/server/db");
  await db.$disconnect();
});
