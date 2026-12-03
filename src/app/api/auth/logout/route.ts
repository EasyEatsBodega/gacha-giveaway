import { json, route } from "@/server/http";
import { getSession } from "@/server/session";

export const POST = route(async () => {
  const session = await getSession();
  session.destroy();
  return json({ ok: true });
});
