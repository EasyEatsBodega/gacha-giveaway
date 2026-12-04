import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { EntryAction } from "@/server/giveaway/admin-schemas";
import { conflict, json, notFound, parseJson, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const { id } = await params;
  const body = await parseJson(req, EntryAction);
  const entry = await db.entry.findUnique({ where: { id }, include: { giveaway: true } });
  if (!entry) throw notFound("Entry not found");
  if (entry.giveaway.status === "DRAWN") throw conflict("Entries are locked once winners are drawn");

  const data =
    body.action === "disqualify"
      ? { status: "DISQUALIFIED" as const, disqualifiedReason: body.reason }
      : body.action === "reinstate"
        ? { status: "ACTIVE" as const, disqualifiedReason: null }
        : { manualAdjustment: body.manualAdjustment, adjustmentReason: body.reason };

  const updated = await db.$transaction(async (tx) => {
    const u = await tx.entry.update({ where: { id }, data });
    await audit(tx, {
      actor: admin,
      action: `entry.${body.action}`,
      subjectType: "entry",
      subjectId: id,
      details: { ...body, walletAddress: entry.walletAddress, before: { status: entry.status, manualAdjustment: entry.manualAdjustment } },
    });
    return u;
  });
  return json({ entry: updated });
});
