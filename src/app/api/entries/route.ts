import { z } from "zod";
import { requireUser } from "@/server/admin";
import { enterGiveaway } from "@/server/giveaway/entries";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { clientIp, json, notFound, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

// Strict: any extra key (walletAddress, address, recipient, …) is rejected with 400.
// The entry's wallet is always the signed-in address.
const Body = z.strictObject({ giveawayId: z.string().min(1) });

export const POST = route(async (req) => {
  const wallet = await requireUser();
  const body = await parseJson(req, Body);
  await enforce(LIMITS.entryIp(clientIp(req)), LIMITS.entryAddr(wallet));
  const g = await giveawayOrThrow(body.giveawayId);
  if (g.status === "DRAFT") throw notFound("Giveaway not found");
  const result = await enterGiveaway(g, wallet);
  return json(
    {
      walletAddress: wallet,
      created: result.created,
      breakdown: result.breakdown,
      purchases: result.purchases,
      scanError: result.scanError,
    },
    { status: result.created ? 201 : 200 },
  );
});
