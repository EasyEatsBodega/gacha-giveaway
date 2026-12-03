import { requireAdmin } from "@/server/admin";
import { db } from "@/server/db";
import { runDraw } from "@/server/giveaway/draw";
import { json, route } from "@/server/http";

type Ctx = { params: Promise<{ id: string }> };

export const dynamic = "force-dynamic";

function serialize(d: Awaited<ReturnType<typeof runDraw>>) {
  return {
    ...d,
    winners: d.winners.map((w) => ({ ...w, ripCostUsdc: w.ripCostUsdc?.toString() ?? null })),
  };
}

export const GET = route<Ctx>(async (_req, { params }) => {
  await requireAdmin();
  const draw = await db.draw.findUnique({
    where: { giveawayId: (await params).id },
    include: { winners: { orderBy: { position: "asc" } } },
  });
  return json({ draw: draw ? serialize(draw) : null });
});

export const POST = route<Ctx>(async (_req, { params }) => {
  const admin = await requireAdmin();
  const draw = await runDraw((await params).id, admin);
  return json({ draw: serialize(draw) }, { status: 201 });
});
