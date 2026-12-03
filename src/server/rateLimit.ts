import "server-only";
import { db } from "./db";
import { HttpError } from "./http";

export type Limit = { key: string; max: number; windowSeconds: number };

/**
 * Fixed-window counter in Postgres (works across serverless instances).
 * Returns true if the request is within the limit.
 */
export async function hit({ key, max, windowSeconds }: Limit): Promise<boolean> {
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count")
    VALUES (${key}, now(), 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < now() - make_interval(secs => ${windowSeconds})
                     THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < now() - make_interval(secs => ${windowSeconds})
                     THEN now() ELSE "RateLimit"."windowStart" END
    RETURNING "count"`;
  return (rows[0]?.count ?? 0) <= max;
}

/** Throws 429 if any of the limits is exceeded. Every limit is counted, even after one fails. */
export async function enforce(...limits: Limit[]) {
  const results = await Promise.all(limits.map(hit));
  if (results.some((ok) => !ok)) {
    throw new HttpError(429, "Too many requests. Wait a minute and try again.");
  }
}

export const LIMITS = {
  nonceIp: (ip: string): Limit => ({ key: `nonce:ip:${ip}`, max: 30, windowSeconds: 60 }),
  nonceAddr: (a: string): Limit => ({ key: `nonce:addr:${a}`, max: 10, windowSeconds: 60 }),
  verifyIp: (ip: string): Limit => ({ key: `verify:ip:${ip}`, max: 30, windowSeconds: 60 }),
  verifyAddr: (a: string): Limit => ({ key: `verify:addr:${a}`, max: 10, windowSeconds: 60 }),
  // Wallet lookups hit the RPC, so keep these tight.
  checkIp: (ip: string): Limit => ({ key: `check:ip:${ip}`, max: 20, windowSeconds: 600 }),
  checkAddr: (a: string): Limit => ({ key: `check:addr:${a}`, max: 10, windowSeconds: 600 }),
  entryIp: (ip: string): Limit => ({ key: `entry:ip:${ip}`, max: 30, windowSeconds: 600 }),
  entryAddr: (a: string): Limit => ({ key: `entry:addr:${a}`, max: 10, windowSeconds: 600 }),
};
