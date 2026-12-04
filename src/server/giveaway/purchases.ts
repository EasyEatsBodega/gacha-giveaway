import "server-only";
import type { Giveaway, Prisma } from "@prisma/client";
import { chainOf, type ChainKind } from "@/lib/chains";
import { db } from "../db";
import { badRequest, conflict } from "../http";
import { chainServices, implFor, type ChainServices } from "../verification";
import type { Pull, TxVerification } from "../verification/types";

const windowOf = (g: Giveaway) => ({ start: g.purchaseWindowStart, end: g.purchaseWindowEnd });

/** Only cards that came from the gacha into this wallet are stored; everything else is noise. */
const keep = (p: Pull) => p.checks.some((c) => c.id === "received" && c.passed) && p.checks.some((c) => c.id === "from_gacha" && c.passed);

function row(g: Giveaway, wallet: string, p: Pull, source: "scan" | "manual") {
  return {
    giveawayId: g.id,
    walletAddress: wallet,
    chain: p.chain,
    txHash: p.txHash,
    cardId: p.cardId,
    fromAddress: p.fromAddress,
    qualifies: p.qualifies,
    checks: p.checks as unknown as Prisma.InputJsonValue,
    amountUsdc: p.amountUsdc,
    timestamp: p.timestamp,
    blockNumber: p.blockNumber,
    source,
  };
}

async function inBatches<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>) {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return out;
}

/** Look for new pulls since the last scan and store them. */
export async function scanWallet(g: Giveaway, wallet: string, services: ChainServices = chainServices()) {
  const chain = chainOf(wallet) as ChainKind;
  const impl = implFor(wallet, services);
  const key = { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } };
  const prev = await db.walletScan.findUnique({ where: key });

  // Base scans return card-delivery hashes, which the verifier resolves to the purchase tx that's
  // stored, so they never match `known` and get re-verified; skipDuplicates keeps that harmless.
  const { txHashes, cursor } = await impl.scanner.scan({ wallet, window: windowOf(g), cursor: prev?.cursor ?? null });
  const known = new Set(
    (await db.purchase.findMany({ where: { giveawayId: g.id, chain, txHash: { in: txHashes } }, select: { txHash: true } })).map((p) => p.txHash),
  );
  const results = await inBatches(txHashes.filter((h) => !known.has(h)), 8, (txHash) => impl.verifier.verifyTx({ txHash, wallet, window: windowOf(g) }));
  const rows = results.flatMap((r) => r.pulls.filter(keep).map((p) => row(g, wallet, p, "scan")));
  if (rows.length) await db.purchase.createMany({ data: rows, skipDuplicates: true });

  await db.walletScan.upsert({
    where: key,
    create: { giveawayId: g.id, walletAddress: wallet, chain, cursor },
    update: { cursor, scannedAt: new Date() },
  });
  return { newPulls: rows.length, cursor };
}

/**
 * "My pull isn't showing": verify a pasted transaction. Only cards the gacha sent to *this*
 * wallet are stored, so nobody can count someone else's pull.
 */
export async function addManualPull(
  g: Giveaway,
  wallet: string,
  tx: { chain: ChainKind; txHash: string },
  services: ChainServices = chainServices(),
): Promise<{ stored: number; result: TxVerification }> {
  if (tx.chain !== chainOf(wallet)) throw badRequest(`That's a ${tx.chain === "solana" ? "Solana" : "Base"} transaction, but this wallet is on ${chainOf(wallet) === "solana" ? "Solana" : "Base"}`);
  const result = await implFor(wallet, services).verifier.verifyTx({ txHash: tx.txHash, wallet, window: windowOf(g) });
  const pulls = result.pulls.filter(keep);
  if (!pulls.length) return { stored: 0, result };
  // On Base a pasted delivery tx resolves to its purchase tx, so look up the hashes actually stored.
  const hashes = [...new Set(pulls.map((p) => p.txHash))];
  const others = await db.purchase.findMany({ where: { giveawayId: g.id, chain: tx.chain, txHash: { in: hashes }, walletAddress: { not: wallet } } });
  if (others.some((o) => pulls.some((p) => p.cardId === o.cardId))) throw conflict("That pull is already counted for another wallet");
  const r = await db.purchase.createMany({ data: pulls.map((p) => row(g, wallet, p, "manual")), skipDuplicates: true });
  return { stored: r.count, result };
}

export async function purchasesFor(giveawayId: string, wallet: string) {
  return db.purchase.findMany({ where: { giveawayId, walletAddress: wallet }, orderBy: [{ timestamp: "asc" }, { cardId: "asc" }] });
}

export function purchaseView(p: Awaited<ReturnType<typeof purchasesFor>>[number]) {
  return {
    id: p.id,
    chain: p.chain,
    txHash: p.txHash,
    cardId: p.cardId,
    fromAddress: p.fromAddress,
    qualifies: p.qualifies,
    checks: p.checks,
    amountUsdc: p.amountUsdc?.toString() ?? null,
    timestamp: p.timestamp,
    source: p.source,
  };
}

/** Breakdown key for a pull (one tx can hold several cards). */
export const pullKey = (p: { txHash: string; cardId: string }) => `${p.txHash}:${p.cardId}`;
