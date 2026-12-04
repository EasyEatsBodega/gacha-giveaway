import "server-only";
import type { Giveaway, PackTier } from "@prisma/client";
import { db } from "../db";
import { conflict, notFound } from "../http";

export type GiveawayWithTiers = Giveaway & { tiers: PackTier[] };

/** The giveaway shown to the public: the newest one that isn't a draft. */
export async function currentGiveaway(): Promise<GiveawayWithTiers | null> {
  return db.giveaway.findFirst({
    where: { status: { not: "DRAFT" } },
    orderBy: { createdAt: "desc" },
    include: { tiers: { orderBy: { minPriceUsdc: "asc" } } },
  });
}

export async function giveawayOrThrow(id: string): Promise<GiveawayWithTiers> {
  const g = await db.giveaway.findUnique({
    where: { id },
    include: { tiers: { orderBy: { minPriceUsdc: "asc" } } },
  });
  if (!g) throw notFound("Giveaway not found");
  return g;
}

export function entriesOpen(g: Giveaway, now = new Date()) {
  return g.status === "OPEN" && now < g.entriesCloseAt;
}

export function assertEntriesOpen(g: Giveaway, now = new Date()) {
  if (!entriesOpen(g, now)) throw conflict("This giveaway isn't accepting entries");
}

export function tiersForMath(tiers: PackTier[]) {
  return tiers.map((t) => ({ id: t.id, name: t.name, minPriceUsdc: t.minPriceUsdc.toString(), bonusEntries: t.bonusEntries }));
}

export function publicGiveaway(g: GiveawayWithTiers, now = new Date()) {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    status: g.status,
    open: entriesOpen(g, now),
    purchaseWindowStart: g.purchaseWindowStart,
    purchaseWindowEnd: g.purchaseWindowEnd,
    entriesCloseAt: g.entriesCloseAt,
    baseEntries: g.baseEntries,
    maxBonusEntries: g.maxBonusEntries,
    unpricedBonusEntries: g.unpricedBonusEntries,
    numWinners: g.numWinners,
    tiers: tiersForMath(g.tiers).map(({ name, minPriceUsdc, bonusEntries }) => ({ name, minPriceUsdc, bonusEntries })),
  };
}
