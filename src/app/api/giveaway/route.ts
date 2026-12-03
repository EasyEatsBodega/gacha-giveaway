import { getEnv } from "@/server/env";
import { currentGiveaway, publicGiveaway } from "@/server/giveaway/giveaways";
import { json, route } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const g = await currentGiveaway();
  return json({ giveaway: g ? publicGiveaway(g) : null, chainId: getEnv().CHAIN_ID });
});
