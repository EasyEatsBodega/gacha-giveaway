import { requireAdmin } from "@/server/admin";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { scanWallet } from "@/server/giveaway/purchases";
import { HttpError, json, notFound, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route<Ctx>(async (_req, { params }) => {
  const admin = await requireAdmin();
  const entry = await db.entry.findUnique({ where: { id: (await params).id } });
  if (!entry) throw notFound("Entry not found");
  const g = await giveawayOrThrow(entry.giveawayId);
  let result;
  try {
    result = await scanWallet(g, entry.walletAddress);
  } catch (err) {
    console.error(err);
    throw new HttpError(502, err instanceof Error && err.name === "WalletTooActiveError" ? err.message : "Chain lookup failed. Check the RPC URL settings and retry.");
  }
  await audit(db, {
    actor: admin,
    action: "entry.rescanned",
    subjectType: "entry",
    subjectId: entry.id,
    details: { newPulls: result.newPulls, cursor: result.cursor },
  });
  return json({ newPulls: result.newPulls });
});
