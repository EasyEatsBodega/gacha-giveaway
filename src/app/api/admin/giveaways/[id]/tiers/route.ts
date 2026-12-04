import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { TiersInput } from "@/server/giveaway/admin-schemas";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { conflict, json, parseJson, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

/** Replace the tier table. Entry counts are computed from tiers live, so this applies retroactively. */
export const PUT = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const { id } = await params;
  const { tiers } = await parseJson(req, TiersInput);
  const g = await giveawayOrThrow(id);
  if (g.status === "DRAWN") throw conflict("Tiers are locked once winners are drawn");
  const saved = await db.$transaction(async (tx) => {
    await tx.packTier.deleteMany({ where: { giveawayId: id } });
    await tx.packTier.createMany({ data: tiers.map((t) => ({ ...t, giveawayId: id })) });
    await audit(tx, {
      actor: admin,
      action: "giveaway.tiers_updated",
      subjectType: "giveaway",
      subjectId: id,
      details: { before: g.tiers.map((t) => ({ name: t.name, minPriceUsdc: t.minPriceUsdc.toString(), bonusEntries: t.bonusEntries })), after: tiers },
    });
    return tx.packTier.findMany({ where: { giveawayId: id }, orderBy: { minPriceUsdc: "asc" } });
  });
  return json({ tiers: saved.map((t) => ({ ...t, minPriceUsdc: t.minPriceUsdc.toString() })) });
});
