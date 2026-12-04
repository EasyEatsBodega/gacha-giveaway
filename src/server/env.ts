import "server-only";
import { z } from "zod";
import { getAddress, isAddress, type Address } from "viem";
import { isSolanaAddress, normalizeAnyAddress, type ChainKind } from "@/lib/chains";

function list(raw: string | undefined) {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const evmList = (name: string) =>
  z
    .string()
    .default("")
    .transform((raw, ctx) => {
      const out: Address[] = [];
      for (const p of list(raw)) {
        if (!isAddress(p, { strict: false })) {
          ctx.addIssue({ code: "custom", message: `${name}: "${p}" is not a valid EVM address` });
          return z.NEVER;
        }
        out.push(getAddress(p));
      }
      return out;
    });

const solanaList = (name: string) =>
  z
    .string()
    .default("")
    .transform((raw, ctx) => {
      const out = list(raw);
      for (const p of out) {
        if (!isSolanaAddress(p)) {
          ctx.addIssue({ code: "custom", message: `${name}: "${p}" is not a valid Solana address` });
          return z.NEVER;
        }
      }
      return out;
    });

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
    APP_DOMAIN: z
      .string()
      .min(1)
      .refine((v) => !v.includes("/"), "APP_DOMAIN is a host (e.g. giveaway.example.com), not a URL"),
    ENABLED_CHAINS: z
      .string()
      .default("solana")
      .transform((raw) => [...new Set(list(raw).map((c) => c.toLowerCase()))])
      .pipe(z.array(z.enum(["solana", "base"])).min(1, "ENABLED_CHAINS must list solana and/or base")),
    // Admin wallets on any enabled chain (EVM or Solana addresses).
    ADMIN_WALLETS: z
      .string()
      .default("")
      .transform((raw, ctx) => {
        const out: string[] = [];
        for (const p of list(raw)) {
          const n = normalizeAnyAddress(p);
          if (!n) {
            ctx.addIssue({ code: "custom", message: `ADMIN_WALLETS: "${p}" is not a valid address` });
            return z.NEVER;
          }
          out.push(n.address);
        }
        if (!out.length) ctx.addIssue({ code: "custom", message: "ADMIN_WALLETS must list at least one address" });
        return out;
      }),

    // --- Solana ---
    SOLANA_RPC_URL: z.url().optional(),
    SOLANA_CLUSTER: z.enum(["mainnet", "devnet"]).default("mainnet"),
    // Addresses Collector Crypt's gacha sends pulled cards from. TODO(collector-crypt): confirm.
    SOLANA_GACHA_ADDRESSES: solanaList("SOLANA_GACHA_ADDRESSES"),
    SOLANA_USDC_MINT: z.string().default("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
    // Safety cap on how far back we page through one wallet's history per scan.
    SOLANA_MAX_SIGNATURES_PER_SCAN: z.coerce.number().int().min(100).default(5_000),

    // --- Base ---
    CHAIN_ID: z.coerce.number().int().refine((v) => v === 8453 || v === 84532, {
      message: "CHAIN_ID must be 8453 (Base) or 84532 (Base Sepolia)",
    }).default(8453),
    BASE_RPC_URL: z.url().optional(),
    // Collector Crypt's gacha contracts on Base: buyers pay these and they emit the purchase event.
    BASE_GACHA_ADDRESSES: evmList("BASE_GACHA_ADDRESSES"),
    // Contracts that emit the card-revealed event when a purchased card is delivered.
    BASE_REVEAL_CONTRACTS: evmList("BASE_REVEAL_CONTRACTS"),
    // Optional: only count cards from these NFT contracts.
    BASE_CARD_CONTRACTS: evmList("BASE_CARD_CONTRACTS"),
    // Longest gap, in minutes, between buying a pack and its card arriving.
    BASE_REVEAL_WINDOW_MINUTES: z.coerce.number().int().min(1).default(60),
    USDC_CONTRACT_ADDRESS: z
      .string()
      .default("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")
      .refine((v) => isAddress(v, { strict: false }), "must be a valid address")
      .transform((v) => getAddress(v)),
    // Blocks per eth_getLogs request. Base makes a block every 200ms, so 50,000 is about 2.8 hours.
    LOG_SCAN_CHUNK_BLOCKS: z.coerce.number().int().min(100).default(50_000),
  })
  .superRefine((e, ctx) => {
    if (e.ENABLED_CHAINS.includes("solana")) {
      if (!e.SOLANA_RPC_URL) ctx.addIssue({ code: "custom", path: ["SOLANA_RPC_URL"], message: "required when solana is enabled" });
      if (!e.SOLANA_GACHA_ADDRESSES.length)
        ctx.addIssue({ code: "custom", path: ["SOLANA_GACHA_ADDRESSES"], message: "required when solana is enabled" });
    }
    if (e.ENABLED_CHAINS.includes("base")) {
      if (!e.BASE_RPC_URL) ctx.addIssue({ code: "custom", path: ["BASE_RPC_URL"], message: "required when base is enabled" });
      if (!e.BASE_GACHA_ADDRESSES.length)
        ctx.addIssue({ code: "custom", path: ["BASE_GACHA_ADDRESSES"], message: "required when base is enabled" });
      if (!e.BASE_REVEAL_CONTRACTS.length)
        ctx.addIssue({ code: "custom", path: ["BASE_REVEAL_CONTRACTS"], message: "required when base is enabled" });
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Parse and validate env vars. Throws a readable error listing every problem. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse({
    ...source,
    // Treat empty strings as missing so `FOO=` fails fast or falls back to the default.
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
  return env.ADMIN_WALLETS.includes(addr);
}

export function chainEnabled(chain: ChainKind, env: Env = getEnv()) {
  return env.ENABLED_CHAINS.includes(chain);
}

/** Public, non-secret settings the browser needs. */
export function publicConfig(env: Env = getEnv()) {
  return { chains: env.ENABLED_CHAINS, baseChainId: env.CHAIN_ID, solanaCluster: env.SOLANA_CLUSTER };
}
