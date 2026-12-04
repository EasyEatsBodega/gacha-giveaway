import "server-only";
import { randomBytes } from "node:crypto";
import type { Hex } from "viem";
import { canonicalSnapshot, DRAW_ALGORITHM, snapshotHash, weightedDraw } from "@/lib/draw";
import { db } from "../db";
import { audit } from "../audit";
import { conflict } from "../http";
import { giveawayOrThrow } from "./giveaways";
import { allEntriesWithCounts } from "./entries";

/**
 * Draw winners once. The giveaway must be closed (or past entriesCloseAt). The seed, the full
 * weighted snapshot and its hash are stored so the result can be independently recomputed.
 */
export async function runDraw(giveawayId: string, admin: string, opts: { seed?: Hex; now?: Date } = {}) {
  const g = await giveawayOrThrow(giveawayId);
  const now = opts.now ?? new Date();
  if (g.status === "DRAWN") throw conflict("Winners have already been drawn for this giveaway");
  if (g.status === "DRAFT") throw conflict("Open and close the giveaway before drawing");
  if (g.status === "OPEN" && now < g.entriesCloseAt) throw conflict("Entries are still open. Close the giveaway first.");

  const rows = (await allEntriesWithCounts(g)).map((r) => ({
    entryId: r.entry.id,
    walletAddress: r.entry.walletAddress,
    weight: r.breakdown.total,
  }));
  const snapshot = canonicalSnapshot(rows);
  if (snapshot.length === 0) throw conflict("There are no eligible entries to draw from");

  const seed = opts.seed ?? (`0x${randomBytes(32).toString("hex")}` as Hex);
  const winners = weightedDraw(snapshot, seed, g.numWinners);
  const totalEntries = snapshot.reduce((s, r) => s + r.weight, 0);

  return db.$transaction(async (tx) => {
    // Flip status first with a guard so two concurrent draws can't both proceed.
    const flipped = await tx.giveaway.updateMany({
      where: { id: g.id, status: { in: ["OPEN", "CLOSED"] } },
      data: { status: "DRAWN" },
    });
    if (flipped.count !== 1) throw conflict("Winners have already been drawn for this giveaway");

    const draw = await tx.draw.create({
      data: {
        giveawayId: g.id,
        algorithm: DRAW_ALGORITHM,
        seed,
        snapshot,
        snapshotHash: snapshotHash(snapshot),
        totalEntries,
        entrantCount: snapshot.length,
        drawnBy: admin,
        winners: {
          create: winners.map((w, i) => ({ entryId: w.entryId, walletAddress: w.walletAddress, position: i + 1 })),
        },
      },
      include: { winners: { orderBy: { position: "asc" } } },
    });
    await audit(tx, {
      actor: admin,
      action: "giveaway.drawn",
      subjectType: "giveaway",
      subjectId: g.id,
      details: { seed, snapshotHash: draw.snapshotHash, totalEntries, winners: winners.map((w) => w.walletAddress) },
    });
    return draw;
  });
}
