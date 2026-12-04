import { z } from "zod";
import { claimedAddress, finishSignIn } from "@/server/auth/signin";
import { isAdminAddress } from "@/server/env";
import { clientIp, json, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";
import { getSession } from "@/server/session";
import { chainOf } from "@/lib/chains";

const Body = z.strictObject({
  message: z.string().min(1).max(4000),
  // 0x-hex for EVM wallets, base58 for Solana wallets.
  signature: z.string().min(1).max(4000).regex(/^(0x[0-9a-fA-F]+|[1-9A-HJ-NP-Za-km-z]+)$/, "Malformed signature"),
});

export const POST = route(async (req) => {
  const body = await parseJson(req, Body);
  const limits = [LIMITS.verifyIp(clientIp(req))];
  const claimed = claimedAddress(body.message);
  if (claimed) limits.push(LIMITS.verifyAddr(claimed));
  await enforce(...limits);

  const address = await finishSignIn(body);
  const session = await getSession();
  session.address = address;
  session.signedInAt = Date.now();
  await session.save();
  return json({ address, chain: chainOf(address), isAdmin: isAdminAddress(address) });
});
