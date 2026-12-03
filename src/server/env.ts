import "server-only";
import { z } from "zod";
import { getAddress, isAddress, type Address } from "viem";

const addressList = (name: string, { allowEmpty }: { allowEmpty: boolean }) =>
  z
    .string()
    .default("")
    .transform((raw, ctx) => {
      const parts = raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const out: Address[] = [];
      for (const p of parts) {
        if (!isAddress(p, { strict: false })) {
          ctx.addIssue({ code: "custom", message: `${name}: "${p}" is not a valid address` });
          return z.NEVER;
        }
        out.push(getAddress(p));
      }
      if (!allowEmpty && out.length === 0) {
        ctx.addIssue({ code: "custom", message: `${name} must list at least one address` });
        return z.NEVER;
      }
      return out;
    });

const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), "must be a valid address")
  .transform((v) => getAddress(v));

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
    APP_DOMAIN: z
      .string()
      .min(1)
      .refine((v) => !v.includes("/"), "APP_DOMAIN is a host (e.g. bogo.example.com), not a URL"),
    CHAIN_ID: z.coerce.number().int().refine((v) => v === 8453 || v === 84532, {
      message: "CHAIN_ID must be 8453 (Base) or 84532 (Base Sepolia)",
    }),
    BASE_RPC_URL: z.url(),
    GACHA_CONTRACT_ADDRESSES: addressList("GACHA_CONTRACT_ADDRESSES", { allowEmpty: false }),
    USDC_CONTRACT_ADDRESS: address,
    ADMIN_WALLETS: addressList("ADMIN_WALLETS", { allowEmpty: false }),

    // Optional
    GACHA_PURCHASE_SELECTORS: z
      .string()
      .default("")
      .transform((raw) =>
        raw
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().regex(/^0x[0-9a-f]{8}$/, "selectors look like 0x12345678"))),
    CARD_NFT_CONTRACT_ADDRESSES: addressList("CARD_NFT_CONTRACT_ADDRESSES", { allowEmpty: true }),
    // Max block range per eth_getLogs call when scanning a wallet's USDC transfers.
    LOG_SCAN_CHUNK_BLOCKS: z.coerce.number().int().min(100).default(10_000),
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Parse and validate env vars. Throws a readable error listing every problem. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse({
    ...source,
    // Treat empty strings as missing for required vars so `FOO=` fails fast.
    ...Object.fromEntries(Object.entries(source).filter(([, v]) => v === "").map(([k]) => [k, undefined])),
  });
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(env)"}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`);
  }
  return parsed.data;
}

export function getEnv(): Env {
  cached ??= loadEnv();
  return cached;
}

/** Test hook: forget the cached env so the next getEnv() re-reads process.env. */
export function resetEnvCache() {
  cached = undefined;
}

export function isLocalDomain(domain: string) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(domain);
}

/** The single origin the app is served from, derived from APP_DOMAIN. */
export function appOrigin(env: Env = getEnv()) {
  return `${isLocalDomain(env.APP_DOMAIN) ? "http" : "https"}://${env.APP_DOMAIN}`;
}

export function isAdminAddress(addr: string, env: Env = getEnv()) {
  return env.ADMIN_WALLETS.includes(addr as Address);
}
