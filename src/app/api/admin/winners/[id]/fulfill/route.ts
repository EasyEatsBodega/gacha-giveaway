import { requireAdmin } from "@/server/admin";
import { FulfillInput } from "@/server/giveaway/admin-schemas";
import { fulfillWinner } from "@/server/giveaway/winners";
import { json, parseJson, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route<Ctx>(async (req, { params }) => {
  const admin = await requireAdmin();
  const body = await parseJson(req, FulfillInput);
  const w = await fulfillWinner(
    (await params).id,
    { ripTxHash: body.ripTxHash.txHash, transferTx: body.transferTxHash, ripCostUsdc: body.ripCostUsdc, cardId: body.cardId },
    admin,
  );
  return json({ winner: { ...w, ripCostUsdc: w.ripCostUsdc?.toString() ?? null } });
});
