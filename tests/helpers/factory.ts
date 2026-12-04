import { db } from "@/server/db";
import { ADMIN } from "../test-env";

export async function makeGiveaway(over: Partial<Parameters<typeof db.giveaway.create>[0]["data"]> = {}) {
  return db.giveaway.create({
    data: {
      name: "December drop",
      status: "OPEN",
      purchaseWindowStart: new Date("2026-12-01T00:00:00Z"),
      purchaseWindowEnd: new Date("2026-12-20T00:00:00Z"),
      entriesCloseAt: new Date("2099-01-01T00:00:00Z"),
      baseEntries: 1,
      numWinners: 1,
      unpricedBonusEntries: 1,
      createdBy: ADMIN,
      tiers: {
        create: [
          { name: "Bronze", minPriceUsdc: "25", bonusEntries: 2 },
          { name: "Silver", minPriceUsdc: "50", bonusEntries: 5 },
          { name: "Gold", minPriceUsdc: "100", bonusEntries: 12 },
        ],
      },
      ...over,
    },
    include: { tiers: true },
  });
}
