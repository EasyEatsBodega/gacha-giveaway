import { z } from "zod";
import { zWallet } from "@/server/address";
import { chainEnabled } from "@/server/env";
import { previewWallet } from "@/server/giveaway/entries";
import { giveawayOrThrow } from "@/server/giveaway/giveaways";
import { badRequest, clientIp, json, notFound, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

// Public lookup of a pasted wallet: what purchases we can see and how many entries it would get.
// Reads public chain data only. Does not enter the giveaway (that needs a signature).
const Body = z.strictObject({ giveawayId: z.string().min(1), address: zWallet });

export const POST = route(async (req) => {
  const body = await parseJson(req, Body);
  const { chain, address } = body.address;
  if (!chainEnabled(chain)) throw badRequest(`${chain === "solana" ? "Solana" : "Base"} wallets aren't accepted in this giveaway`);
  await enforce(LIMITS.checkIp(clientIp(req)), LIMITS.checkAddr(address));
  const g = await giveawayOrThrow(body.giveawayId);
  if (g.status === "DRAFT") throw notFound("Giveaway not found");
  const preview = await previewWallet(g, address);
  return json({ address, chain, ...preview });
});
