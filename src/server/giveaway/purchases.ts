import "server-only";
import type { Giveaway, Prisma } from "@prisma/client";
import type { Address, Hex } from "viem";
import { db } from "../db";
import { conflict } from "../http";
import { chainServices, type ChainServices } from "../verification";
import type { VerificationResult } from "../verification/types";

function windowOf(g: Giveaway) {
  return { start: g.purchaseWindowStart, end: g.purchaseWindowEnd };
}

function purchaseRow(g: Giveaway, wallet: Address, r: VerificationResult, source: "scan" | "manual") {
  return {
    giveawayId: g.id,
    walletAddress: wallet,
    txHash: r.txHash,
    qualifies: r.allPassed,
    checks: r.checks as unknown as Prisma.InputJsonValue,
    amountUsdc: r.amountUsdc,
    timestamp: r.timestamp,
    blockNumber: r.blockNumber,
    source,
  };
}

/** Resolve (and cache) the block range covering the purchase window. */
async function blockRange(g: Giveaway, chain: ChainServices) {
  const latest = await chain.scanner.latestBlock();
  let start = g.startBlock;
  if (start === null) {
    start = await chain.scanner.blockAtOrAfter(g.purchaseWindowStart);
    await db.giveaway.update({ where: { id: g.id }, data: { startBlock: start } });
  }
  let end = g.endBlock;
  if (end === null) {
    if (g.purchaseWindowEnd.getTime() < Date.now() - 60_000) {
      end = await chain.scanner.blockAtOrBefore(g.purchaseWindowEnd);
      await db.giveaway.update({ where: { id: g.id }, data: { endBlock: end } });
    } else {
      end = latest; // window still running
    }
  }
  return { start, end: end < latest ? end : latest };
}

/**
 * Scan the wallet's on-chain activity for new purchases since the last scan and store them.
 * Only transactions that touched a gacha contract are kept; other USDC transfers are ignored.
 */
export async function scanWallet(g: Giveaway, wallet: Address, chain: ChainServices = chainServices()) {
  const range = await blockRange(g, chain);
  const prev = await db.walletScan.findUnique({
    where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } },
  });
  const from = prev && prev.scannedToBlock + 1n > range.start ? prev.scannedToBlock + 1n : range.start;
  if (from > range.end) return { scannedFrom: null, scannedTo: range.end, newPurchases: 0 };

  const candidates = await chain.scanner.candidateTxs(wallet, from, range.end);
  const known = new Set(
    (
      await db.purchase.findMany({
        where: { giveawayId: g.id, txHash: { in: candidates.map((c) => c.txHash) } },
        select: { txHash: true },
      })
    ).map((p) => p.txHash),
  );

  const rows = [];
  for (const c of candidates) {
    if (known.has(c.txHash)) continue;
    const r = await chain.verifier.verify({ txHash: c.txHash, claimant: wallet, window: windowOf(g) });
    const touchedGacha = c.paidGacha || r.checks.some((ch) => ch.id === "pack_purchase" && ch.passed);
    if (touchedGacha) rows.push(purchaseRow(g, wallet, r, "scan"));
  }
  if (rows.length) await db.purchase.createMany({ data: rows, skipDuplicates: true });

  await db.walletScan.upsert({
    where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } },
    create: { giveawayId: g.id, walletAddress: wallet, scannedToBlock: range.end },
    update: { scannedToBlock: range.end, scannedAt: new Date() },
  });
  return { scannedFrom: from, scannedTo: range.end, newPurchases: rows.length };
}

/**
 * A signed-in user (or admin, on their behalf) pastes a purchase the scan didn't find.
 * Only stored if the wallet actually sent the transaction, so nobody can park someone
 * else's purchase under their own wallet.
 */
export async function addManualPurchase(
  g: Giveaway,
  wallet: Address,
  txHash: Hex,
  chain: ChainServices = chainServices(),
) {
  const existing = await db.purchase.findUnique({ where: { giveawayId_txHash: { giveawayId: g.id, txHash } } });
  if (existing) {
    if (existing.walletAddress !== wallet) throw conflict("That transaction is already counted for another wallet");
    return { stored: true as const, purchase: existing, result: null };
  }
  const result = await chain.verifier.verify({ txHash, claimant: wallet, window: windowOf(g) });
  const sentByWallet = result.checks.some((c) => c.id === "payer" && c.passed);
  if (!sentByWallet) return { stored: false as const, purchase: null, result };
  const purchase = await db.purchase.create({ data: purchaseRow(g, wallet, result, "manual") });
  return { stored: true as const, purchase, result };
}

export async function purchasesFor(giveawayId: string, wallet: Address) {
  return db.purchase.findMany({
    where: { giveawayId, walletAddress: wallet },
    orderBy: { timestamp: "asc" },
  });
}

export function purchaseView(p: Awaited<ReturnType<typeof purchasesFor>>[number]) {
  return {
    id: p.id,
    txHash: p.txHash,
    qualifies: p.qualifies,
    checks: p.checks,
    amountUsdc: p.amountUsdc?.toString() ?? null,
    timestamp: p.timestamp,
    source: p.source,
  };
}
