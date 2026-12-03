import "server-only";
import type { Entry, Giveaway, PackTier } from "@prisma/client";
import type { Address } from "viem";
import { computeEntries } from "@/lib/entries";
import { db } from "../db";
import { audit } from "../audit";
import { assertEntriesOpen, tiersForMath } from "./giveaways";
import { purchasesFor, purchaseView, scanWallet } from "./purchases";
import type { ChainServices } from "../verification";

type G = Giveaway & { tiers: PackTier[] };

export async function breakdownFor(g: G, wallet: Address, entry: Entry | null) {
  const purchases = await purchasesFor(g.id, wallet);
  const breakdown = computeEntries({
    giveaway: g,
    tiers: tiersForMath(g.tiers),
    purchases: purchases.map((p) => ({ txHash: p.txHash, qualifies: p.qualifies, amountUsdc: p.amountUsdc?.toString() ?? null })),
    manualAdjustment: entry?.manualAdjustment ?? 0,
    disqualified: entry?.status === "DISQUALIFIED",
  });
  return { purchases: purchases.map(purchaseView), breakdown };
}

/** Scan without entering. Used by the public "check my wallet" step. */
export async function previewWallet(g: G, wallet: Address, chain?: ChainServices) {
  let scanError: string | null = null;
  try {
    await scanWallet(g, wallet, chain);
  } catch (err) {
    console.error("scan failed", err);
    scanError = "We couldn't reach the chain to look up purchases. Try again in a minute.";
  }
  const entry = await db.entry.findUnique({ where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } } });
  return { ...(await breakdownFor(g, wallet, entry)), entered: !!entry, scanError };
}

/**
 * Enter the giveaway. `wallet` must come from the verified session; nothing in the request
 * body can change it. Entering again is idempotent and just refreshes the purchase scan.
 */
export async function enterGiveaway(g: G, wallet: Address, chain?: ChainServices) {
  assertEntriesOpen(g);
  const existing = await db.entry.findUnique({
    where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } },
  });
  let entry = existing;
  if (!entry) {
    entry = await db.$transaction(async (tx) => {
      const created = await tx.entry.upsert({
        where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } },
        create: { giveawayId: g.id, walletAddress: wallet },
        update: {},
      });
      await audit(tx, { actor: wallet, action: "entry.created", subjectType: "entry", subjectId: created.id });
      return created;
    });
  }
  const preview = await previewWallet(g, wallet, chain);
  return { entry, created: !existing, ...preview };
}

export async function myEntryView(g: G, wallet: Address) {
  const entry = await db.entry.findUnique({
    where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } },
    include: { winners: true },
  });
  const { purchases, breakdown } = await breakdownFor(g, wallet, entry);
  const win = entry?.winners[0];
  return {
    entered: !!entry,
    status: entry?.status ?? null,
    disqualifiedReason: entry?.disqualifiedReason ?? null,
    purchases,
    breakdown,
    winner: win
      ? {
          position: win.position,
          fulfilled: !!win.fulfilledAt,
          ripTxHash: win.ripTxHash,
          transferTxHash: win.transferTxHash,
          cardId: win.cardId,
        }
      : null,
  };
}

/** All entries of a giveaway with their computed entry counts (admin view, export, draw). */
export async function allEntriesWithCounts(g: G) {
  const [entries, purchases] = await Promise.all([
    db.entry.findMany({ where: { giveawayId: g.id }, orderBy: { createdAt: "asc" }, include: { winners: true } }),
    db.purchase.findMany({ where: { giveawayId: g.id }, orderBy: { timestamp: "asc" } }),
  ]);
  const byWallet = new Map<string, typeof purchases>();
  for (const p of purchases) byWallet.set(p.walletAddress, [...(byWallet.get(p.walletAddress) ?? []), p]);
  const tiers = tiersForMath(g.tiers);
  return entries.map((e) => {
    const ps = byWallet.get(e.walletAddress) ?? [];
    return {
      entry: e,
      purchases: ps.map(purchaseView),
      breakdown: computeEntries({
        giveaway: g,
        tiers,
        purchases: ps.map((p) => ({ txHash: p.txHash, qualifies: p.qualifies, amountUsdc: p.amountUsdc?.toString() ?? null })),
        manualAdjustment: e.manualAdjustment,
        disqualified: e.status === "DISQUALIFIED",
      }),
    };
  });
}
