import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { ManualPurchase } from "@/server/giveaway/admin-schemas";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { addManualPull } from "@/server/giveaway/purchases";
import { conflict, json, notFound, parseJson, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Add a pull transaction for this entrant. Only cards the gacha sent to the entrant's wallet count. */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const { txHash } = await parseJson(req, ManualPurchase);
  const entry = await db.entry.findUnique({ where: { id: (await params).id } });
  if (!entry) throw notFound("Entry not found");
  const g = await giveawayOrThrow(entry.giveawayId);
  if (g.status === "DRAWN") throw conflict("Entries are locked once winners are drawn");
  const r = await addManualPull(g, entry.walletAddress, txHash);
  const checks = r.result.pulls[0]?.checks ?? r.result.checks;
  await audit(db, {
    actor: admin,
    action: r.stored ? "pull.added_by_admin" : "pull.add_refused",
    subjectType: "entry",
    subjectId: entry.id,
    details: { txHash: txHash.txHash, chain: txHash.chain, stored: r.stored, checks: checks as never },
  });
  return json({ stored: r.stored, checks, pulls: r.result.pulls.length });
});
