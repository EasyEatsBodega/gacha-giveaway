import { requireAdmin } from "@/server/admin";
import { toCsv } from "@/server/csv";
import { db } from "@/server/db";
import { allEntriesWithCounts } from "@/server/giveaway/entries";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { pullKey } from "@/server/giveaway/purchases";
import { route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

/** One row per pull (or one row for an entrant with none), plus winner and prize columns. */
export const GET = route<Ctx>(async (_req, { params }) => {
  await requireAdmin();
  const g = await giveawayOrThrow((await params).id);
  const [rows, draw] = await Promise.all([
    allEntriesWithCounts(g),
    db.draw.findUnique({ where: { giveawayId: g.id }, include: { winners: true } }),
  ]);
  const winnerByEntry = new Map(draw?.winners.map((w) => [w.entryId, w]) ?? []);
  const header = [
    "wallet", "chain", "entry_status", "base_entries", "bonus_entries", "manual_adjustment", "total_entries",
    "pull_tx", "card_id", "pull_from", "pull_qualifies", "pull_usdc_paid", "pull_time", "pull_tier", "pull_bonus",
    "winner_position", "rip_tx", "transfer_tx", "prize_card_id", "rip_cost_usdc", "fulfilled_at",
  ];
  const out: (string | number | null)[][] = [];
  for (const r of rows) {
    const w = winnerByEntry.get(r.entry.id);
    const common = [r.entry.walletAddress, r.entry.chain, r.entry.status, r.breakdown.base, r.breakdown.bonus, r.breakdown.adjustment, r.breakdown.total];
    const winnerCols = [w?.position ?? null, w?.ripTxHash ?? null, w?.transferTxHash ?? null, w?.cardId ?? null, w?.ripCostUsdc?.toString() ?? null, w?.fulfilledAt?.toISOString() ?? null];
    const ps = r.purchases.length ? r.purchases : [null];
    for (const p of ps) {
      const b = p ? r.breakdown.pulls.find((x) => x.key === pullKey(p)) : null;
      out.push([
        ...common,
        p?.txHash ?? null, p?.cardId ?? null, p?.fromAddress ?? null, p ? String(p.qualifies) : null, p?.amountUsdc ?? null,
        p?.timestamp ? new Date(p.timestamp).toISOString() : null, b?.tier ?? null, b?.bonus ?? null,
        ...winnerCols,
      ]);
    }
  }
  const safeName = g.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return new Response(toCsv(header, out), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="giveaway-${safeName}.csv"`,
    },
  });
});
