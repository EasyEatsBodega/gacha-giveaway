import { z } from "zod";
import { requireUser } from "@/server/admin";
import { zTxId } from "@/server/address";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { breakdownFor } from "@/server/giveaway/entries";
import { assertEntriesOpen, giveawayOrThrow } from "@/server/giveaway/giveaways";
import { addManualPull } from "@/server/giveaway/purchases";
import { clientIp, json, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

// "My pull isn't showing": paste the transaction. Wallet comes from the session only.
const Body = z.strictObject({ giveawayId: z.string().min(1), txHash: zTxId });

export const POST = route(async (req) => {
  const wallet = await requireUser();
  const body = await parseJson(req, Body);
  await enforce(LIMITS.entryIp(clientIp(req)), LIMITS.entryAddr(wallet));
  const g = await giveawayOrThrow(body.giveawayId);
  assertEntriesOpen(g);

  const r = await addManualPull(g, wallet, body.txHash);
  if (r.stored) {
    await audit(db, { actor: wallet, action: "pull.submitted", subjectType: "entry", details: { ...body.txHash, cards: r.stored } });
  }
  const entry = await db.entry.findUnique({ where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } } });
  return json({
    stored: r.stored,
    checks: r.result.pulls[0]?.checks ?? r.result.checks,
    ...(await breakdownFor(g, wallet, entry)),
  });
});
