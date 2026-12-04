import { requireUser } from "@/server/admin";
import { myEntryView } from "@/server/giveaway/entries";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { badRequest, json, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const wallet = await requireUser();
  const id = new URL(req.url).searchParams.get("giveawayId");
  if (!id) throw badRequest("Pass ?giveawayId=");
  const g = await giveawayOrThrow(id);
  return json({ walletAddress: wallet, ...(await myEntryView(g, wallet)) });
});
