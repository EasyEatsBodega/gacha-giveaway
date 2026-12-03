import { normalizeAddress } from "@/server/address";
import { issueNonce } from "@/server/auth/siwe";
import { badRequest, clientIp, json, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const address = normalizeAddress(new URL(req.url).searchParams.get("address"));
  if (!address) throw badRequest("Pass ?address=0x…");
  await enforce(LIMITS.nonceIp(clientIp(req)), LIMITS.nonceAddr(address));
  const { message, expiresAt } = await issueNonce(address);
  return json({ message, expiresAt }, { headers: { "Cache-Control": "no-store" } });
});
