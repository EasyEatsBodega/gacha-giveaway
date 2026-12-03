import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { DepositInput } from "@/server/giveaway/admin-schemas";
import { budgetSummary } from "@/server/giveaway/budget";
import { json, parseJson, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireAdmin();
  const deposits = await db.deposit.findMany({ orderBy: { receivedAt: "desc" } });
  return json({
    budget: await budgetSummary(),
    deposits: deposits.map((d) => ({ ...d, amountUsdc: d.amountUsdc.toString() })),
  });
});

export const POST = route(async (req) => {
  const admin = await requireAdmin();
  const body = await parseJson(req, DepositInput);
  const d = await db.$transaction(async (tx) => {
    const created = await tx.deposit.create({ data: { ...body, recordedBy: admin } });
    await audit(tx, { actor: admin, action: "deposit.recorded", subjectType: "deposit", subjectId: created.id, details: body as never });
    return created;
  });
  return json({ deposit: { ...d, amountUsdc: d.amountUsdc.toString() }, budget: await budgetSummary() }, { status: 201 });
});
