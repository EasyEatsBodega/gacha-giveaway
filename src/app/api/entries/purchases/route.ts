import { z } from "zod";
import { requireUser } from "@/server/admin";
import { zTxHash } from "@/server/address";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { breakdownFor } from "@/server/giveaway/entries";
import { assertEntriesOpen, giveawayOrThrow } from "@/server/giveaway/giveaways";
import { addManualPurchase } from "@/server/giveaway/purchases";
import { clientIp, json, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

// "My purchase isn't showing" — paste the tx hash. Wallet comes from the session only.
const Body = z.strictObject({ giveawayId: z.string().min(1), txHash: zTxHash });

export const POST = route(async (req) => {
  const wallet = await requireUser();
  const body = await parseJson(req, Body);
  await enforce(LIMITS.entryIp(clientIp(req)), LIMITS.entryAddr(wallet));
  const g = await giveawayOrThrow(body.giveawayId);
  assertEntriesOpen(g);

  const r = await addManualPurchase(g, wallet, body.txHash);
  if (r.stored && r.result) {
    await audit(db, {
      actor: wallet,
      action: "purchase.submitted",
      subjectType: "purchase",
      subjectId: r.purchase.id,
      details: { txHash: body.txHash, qualifies: r.purchase.qualifies },
    });
  }
  const entry = await db.entry.findUnique({ where: { giveawayId_walletAddress: { giveawayId: g.id, walletAddress: wallet } } });
  return json({
    stored: r.stored,
    checks: r.result?.checks ?? r.purchase?.checks ?? null,
    ...(await breakdownFor(g, wallet, entry)),
  });
});
