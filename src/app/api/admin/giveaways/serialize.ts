import type { Giveaway, PackTier } from "@prisma/client";

export function serializeGiveaway(g: Giveaway & { tiers: PackTier[]; _count?: { entries: number } }) {
  return {
    ...g,
    startBlock: g.startBlock?.toString() ?? null,
    endBlock: g.endBlock?.toString() ?? null,
    tiers: g.tiers.map((t) => ({ ...t, minPriceUsdc: t.minPriceUsdc.toString() })),
    entryCount: g._count?.entries,
  };
}
