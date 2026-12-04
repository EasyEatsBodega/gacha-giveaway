import { requireAdmin } from "@/server/admin";
import { db } from "@/server/db";
import { json, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  await requireAdmin();
  const url = new URL(req.url);
  const before = url.searchParams.get("before");
  const logs = await db.auditLog.findMany({
    where: before ? { createdAt: { lt: new Date(before) } } : {},
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return json({ logs });
});
