import "server-only";
import type { Hex } from "viem";
import { db } from "../db";
import { audit } from "../audit";
import { conflict, HttpError, notFound } from "../http";
import { chainServices, type ChainServices } from "../verification";

/**
 * Record that the prize was sent. The transfer tx is checked on-chain: it must have succeeded
 * and moved the NFT to the winner's own wallet, or we refuse.
 */
export async function fulfillWinner(
  winnerId: string,
  input: { ripTxHash: Hex; transferTxHash: Hex; ripCostUsdc: string; cardId?: string | null },
  admin: string,
  chain: ChainServices = chainServices(),
) {
  const winner = await db.winner.findUnique({ where: { id: winnerId } });
  if (!winner) throw notFound("Winner not found");
  if (winner.fulfilledAt) throw conflict("Already marked fulfilled");

  const check = await chain.transfers.verifyTransfer({
    txHash: input.transferTxHash,
    expectedRecipient: winner.walletAddress,
    tokenId: input.cardId || null,
  });
  if (!check.ok) {
    await audit(db, {
      actor: admin,
      action: "winner.fulfill_refused",
      subjectType: "winner",
      subjectId: winner.id,
      details: { transferTxHash: input.transferTxHash, reason: check.reason },
    });
    throw new HttpError(422, `Refused: ${check.reason}`, { transfers: check.transfers });
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.winner.updateMany({
      where: { id: winner.id, fulfilledAt: null },
      data: {
        ripTxHash: input.ripTxHash,
        transferTxHash: input.transferTxHash,
        ripCostUsdc: input.ripCostUsdc,
        cardId: check.tokenId ?? input.cardId ?? null,
        fulfilledBy: admin,
        fulfilledAt: new Date(),
      },
    });
    if (updated.count !== 1) throw conflict("Already marked fulfilled");
    await audit(tx, {
      actor: admin,
      action: "winner.fulfilled",
      subjectType: "winner",
      subjectId: winner.id,
      details: { ...input, verified: check.reason },
    });
    return tx.winner.findUniqueOrThrow({ where: { id: winner.id } });
  });
}
