import { requireAdmin } from "@/server/admin";
import { allEntriesWithCounts } from "@/server/giveaway/entries";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { json, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

export const GET = route<Ctx>(async (_req, { params }) => {
  await requireAdmin();
  const g = await giveawayOrThrow((await params).id);
  const rows = await allEntriesWithCounts(g);
  return json({
    entries: rows.map((r) => ({
      id: r.entry.id,
      walletAddress: r.entry.walletAddress,
      status: r.entry.status,
      disqualifiedReason: r.entry.disqualifiedReason,
      manualAdjustment: r.entry.manualAdjustment,
      adjustmentReason: r.entry.adjustmentReason,
      createdAt: r.entry.createdAt,
      purchases: r.purchases,
      breakdown: r.breakdown,
    })),
    totals: {
      entrants: rows.length,
      buyers: rows.filter((r) => r.breakdown.bonus > 0).length,
      totalEntries: rows.reduce((s, r) => s + r.breakdown.total, 0),
    },
  });
});
