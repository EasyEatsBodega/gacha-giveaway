import type { Address } from "viem";
import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { ManualPurchase } from "@/server/giveaway/admin-schemas";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { addManualPurchase } from "@/server/giveaway/purchases";
import { conflict, json, notFound, parseJson, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Add a purchase tx for this entrant. It is only counted if the entrant's wallet sent it. */
export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const { txHash } = await parseJson(req, ManualPurchase);
  const entry = await db.entry.findUnique({ where: { id: (await params).id } });
  if (!entry) throw notFound("Entry not found");
  const g = await giveawayOrThrow(entry.giveawayId);
  if (g.status === "DRAWN") throw conflict("Entries are locked once winners are drawn");
  const r = await addManualPurchase(g, entry.walletAddress as Address, txHash);
  await audit(db, {
    actor: admin,
    action: r.stored ? "purchase.added_by_admin" : "purchase.add_refused",
    subjectType: "entry",
    subjectId: entry.id,
    details: { txHash, checks: (r.result?.checks ?? null) as never },
  });
  return json({ stored: r.stored, checks: r.result?.checks ?? r.purchase?.checks ?? null });
});
