import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { UpdateGiveaway } from "@/server/giveaway/admin-schemas";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { badRequest, conflict, json, parseJson, route } from "@/server/http";
import { serializeGiveaway } from "../serialize";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

export const GET = route<Ctx>(async (_req, { params }) => {
  await requireAdmin();
  const g = await giveawayOrThrow((await params).id);
  return json({ giveaway: serializeGiveaway(g) });
});

const ALLOWED: Record<string, string[]> = { DRAFT: ["OPEN"], OPEN: ["CLOSED"], CLOSED: ["OPEN"] };
const WINDOW_FIELDS = ["purchaseWindowStart", "purchaseWindowEnd"] as const;

export const PATCH = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const { id } = await params;
  const patch = await parseJson(req, UpdateGiveaway);
  const g = await giveawayOrThrow(id);

  if (g.status === "DRAWN") throw conflict("A drawn giveaway can't be edited");
  if (patch.status && patch.status !== g.status && !ALLOWED[g.status]?.includes(patch.status)) {
    throw conflict(`Can't move a giveaway from ${g.status} to ${patch.status}`);
  }
  // Purchases already scanned were checked against the old window, so lock it once live.
  if (g.status !== "DRAFT" && WINDOW_FIELDS.some((f) => patch[f] && patch[f]!.getTime() !== g[f].getTime())) {
    throw conflict("The purchase window can only be changed while the giveaway is a draft");
  }
  const start = patch.purchaseWindowStart ?? g.purchaseWindowStart;
  const end = patch.purchaseWindowEnd ?? g.purchaseWindowEnd;
  if (start >= end) throw badRequest("Purchase window must end after it starts");

  const windowChanged = WINDOW_FIELDS.some((f) => patch[f] !== undefined);
  const updated = await db.$transaction(async (tx) => {
    const u = await tx.giveaway.update({
      where: { id },
      data: { ...patch, ...(windowChanged ? { startBlock: null, endBlock: null } : {}) },
      include: { tiers: { orderBy: { minPriceUsdc: "asc" } } },
    });
    await audit(tx, { actor: admin, action: patch.status && patch.status !== g.status ? `giveaway.${patch.status.toLowerCase()}` : "giveaway.updated", subjectType: "giveaway", subjectId: id, details: patch as never });
    return u;
  });
  return json({ giveaway: serializeGiveaway(updated) });
});
