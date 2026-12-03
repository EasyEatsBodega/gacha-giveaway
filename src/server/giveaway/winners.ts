import "server-only";
import { db } from "../db";
import { audit } from "../audit";
import { conflict, HttpError, notFound } from "../http";
import { chainOf } from "@/lib/chains";
import { badRequest } from "../http";
import { chainServices, implFor, type ChainServices } from "../verification";

/**
 * Record that the prize was sent. The transfer tx is checked on-chain: it must have succeeded
 * and moved the NFT to the winner's own wallet, or we refuse.
 */
export async function fulfillWinner(
  winnerId: string,
  input: { ripTxHash: string; transferTx: { chain: string; txHash: string }; ripCostUsdc: string; cardId?: string | null },
  admin: string,
  services: ChainServices = chainServices(),
) {
  const winner = await db.winner.findUnique({ where: { id: winnerId } });
  if (!winner) throw notFound("Winner not found");
  if (winner.fulfilledAt) throw conflict("Already marked fulfilled");

  if (input.transferTx.chain !== chainOf(winner.walletAddress)) {
    throw badRequest("The transfer transaction must be on the winner's chain");
  }
  const check = await implFor(winner.walletAddress, services).transfers.verifyTransfer({
    txHash: input.transferTx.txHash,
    expectedRecipient: winner.walletAddress,
    cardId: input.cardId || null,
  });
  if (!check.ok) {
    await audit(db, {
      actor: admin,
      action: "winner.fulfill_refused",
      subjectType: "winner",
      subjectId: winner.id,
      details: { transferTxHash: input.transferTx.txHash, reason: check.reason },
    });
    throw new HttpError(422, `Refused: ${check.reason}`, { transfers: check.transfers });
  }

  return db.$transaction(async (tx) => {
    const updated = await tx.winner.updateMany({
      where: { id: winner.id, fulfilledAt: null },
      data: {
        ripTxHash: input.ripTxHash,
        transferTxHash: input.transferTx.txHash,
        ripCostUsdc: input.ripCostUsdc,
        cardId: check.cardId ?? input.cardId ?? null,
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
      details: { ripTxHash: input.ripTxHash, transferTxHash: input.transferTx.txHash, ripCostUsdc: input.ripCostUsdc, cardId: input.cardId ?? null, verified: check.reason },
    });
    return tx.winner.findUniqueOrThrow({ where: { id: winner.id } });
  });
}
