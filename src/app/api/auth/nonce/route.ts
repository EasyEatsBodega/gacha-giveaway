import { normalizeAnyAddress } from "@/lib/chains";
import { startSignIn } from "@/server/auth/signin";
import { badRequest, clientIp, json, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";

export const dynamic = "force-dynamic";

export const GET = route(async (req) => {
  const raw = new URL(req.url).searchParams.get("address") ?? "";
  const n = normalizeAnyAddress(raw);
  if (!n) throw badRequest("Pass ?address= with a Solana or EVM wallet address");
  await enforce(LIMITS.nonceIp(clientIp(req)), LIMITS.nonceAddr(n.address));
  const r = await startSignIn(n.address);
  return json(r, { headers: { "Cache-Control": "no-store" } });
});
