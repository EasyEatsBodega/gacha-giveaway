import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { CreateGiveaway } from "@/server/giveaway/admin-schemas";
import { json, parseJson, route } from "@/server/http";
import { serializeGiveaway } from "./serialize";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireAdmin();
  const list = await db.giveaway.findMany({
    orderBy: { createdAt: "desc" },
    include: { tiers: { orderBy: { minPriceUsdc: "asc" } }, _count: { select: { entries: true } } },
  });
  return json({ giveaways: list.map(serializeGiveaway) });
});

export const POST = route(async (req) => {
  const admin = await requireAdmin();
  const { tiers, ...data } = await parseJson(req, CreateGiveaway);
  const g = await db.$transaction(async (tx) => {
    const created = await tx.giveaway.create({
      data: { ...data, createdBy: admin, tiers: { create: tiers } },
      include: { tiers: true, _count: { select: { entries: true } } },
    });
    await audit(tx, { actor: admin, action: "giveaway.created", subjectType: "giveaway", subjectId: created.id, details: { ...data, tiers } as never });
    return created;
  });
  return json({ giveaway: serializeGiveaway(g) }, { status: 201 });
});
