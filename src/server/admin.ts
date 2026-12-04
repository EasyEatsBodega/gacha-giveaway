import "server-only";
import { isAdminAddress } from "./env";
import { forbidden, unauthorized } from "./http";
import { getSessionAddress } from "./session";

/** Every admin route calls this first. UI hiding is not access control. */
export async function requireAdmin(): Promise<string> {
  const address = await getSessionAddress();
  if (!address) throw unauthorized();
  if (!isAdminAddress(address)) throw forbidden("Admins only");
  return address;
}

export async function requireUser(): Promise<string> {
  const address = await getSessionAddress();
  if (!address) throw unauthorized();
  return address;
}
