/**
 * Independently recompute a giveaway's winners from the stored seed and snapshot.
 *   npx tsx scripts/verify-draw.ts <giveawayId>
 */
import { PrismaClient } from "@prisma/client";
import { snapshotHash, weightedDraw, DRAW_ALGORITHM, type SnapshotRow } from "../src/lib/draw";

const db = new PrismaClient();

async function main() {
  const id = process.argv[2];
  if (!id) throw new Error("usage: npx tsx scripts/verify-draw.ts <giveawayId>");
  const draw = await db.draw.findUnique({ where: { giveawayId: id }, include: { winners: { orderBy: { position: "asc" } } } });
  if (!draw) throw new Error("No draw for that giveaway");
  if (draw.algorithm !== DRAW_ALGORITHM) throw new Error(`Unknown algorithm ${draw.algorithm}`);
  const snapshot = draw.snapshot as SnapshotRow[];
  const hashOk = snapshotHash(snapshot) === draw.snapshotHash;
  const recomputed = weightedDraw(snapshot, draw.seed as `0x${string}`, draw.winners.length).map((w) => w.walletAddress);
  const stored = draw.winners.map((w) => w.walletAddress);
  const winnersOk = JSON.stringify(recomputed) === JSON.stringify(stored);
  console.log({ seed: draw.seed, snapshotHash: draw.snapshotHash, hashOk, stored, recomputed, winnersOk });
  if (!hashOk || !winnersOk) process.exit(1);
}

main().finally(() => db.$disconnect());
