import { chainOf } from "@/lib/chains";
import { isAdminAddress } from "@/server/env";
import { json, route } from "@/server/http";
import { getSessionAddress } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const address = await getSessionAddress();
  return json({ address, chain: address ? chainOf(address) : null, isAdmin: address ? isAdminAddress(address) : false });
});
