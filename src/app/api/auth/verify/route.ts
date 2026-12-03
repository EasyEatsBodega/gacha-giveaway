import { z } from "zod";
import { SiweMessage } from "siwe";
import { normalizeAddress } from "@/server/address";
import { verifySiweLogin } from "@/server/auth/siwe";
import { isAdminAddress } from "@/server/env";
import { clientIp, json, parseJson, route } from "@/server/http";
import { enforce, LIMITS } from "@/server/rateLimit";
import { getSession } from "@/server/session";

const Body = z.strictObject({
  message: z.string().min(1).max(4000),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/, "Signature must be hex"),
});

export const POST = route(async (req) => {
  const body = await parseJson(req, Body);
  const limits = [LIMITS.verifyIp(clientIp(req))];
  try {
    const claimed = normalizeAddress(new SiweMessage(body.message).address);
    if (claimed) limits.push(LIMITS.verifyAddr(claimed));
  } catch {
    // malformed; verifySiweLogin will reject it
  }
  await enforce(...limits);

  const address = await verifySiweLogin({ message: body.message, signature: body.signature as `0x${string}` });
  const session = await getSession();
  session.address = address;
  session.signedInAt = Date.now();
  await session.save();
  return json({ address, isAdmin: isAdminAddress(address) });
});
