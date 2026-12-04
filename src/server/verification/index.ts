import "server-only";
import { createPublicClient, http, type PublicClient } from "viem";
import { chainOf, type ChainKind } from "@/lib/chains";
import { getEnv } from "../env";
import { chainFor } from "../chain/client";
import { BasePullScanner, BasePullVerifier, BaseTransferVerifier, type BaseConfig } from "./base";
import { SolanaPullScanner, SolanaPullVerifier, SolanaRpc, SolanaTransferVerifier, type SolanaConfig } from "./solana";
import type { ChainImpl } from "./types";

export type ChainServices = Partial<Record<ChainKind, ChainImpl>>;

let override: ChainServices | undefined;
let cached: ChainServices | undefined;

export function baseImpl(cfg: BaseConfig): ChainImpl {
  return { verifier: new BasePullVerifier(cfg), scanner: new BasePullScanner(cfg), transfers: new BaseTransferVerifier(cfg) };
}

export function solanaImpl(cfg: SolanaConfig): ChainImpl {
  return { verifier: new SolanaPullVerifier(cfg), scanner: new SolanaPullScanner(cfg), transfers: new SolanaTransferVerifier(cfg) };
}

/** One implementation per enabled chain. */
export function chainServices(): ChainServices {
  if (override) return override;
  if (cached) return cached;
  const env = getEnv();
  const out: ChainServices = {};
  if (env.ENABLED_CHAINS.includes("base") && env.BASE_RPC_URL) {
    const client = createPublicClient({
      chain: chainFor(env.CHAIN_ID),
      transport: http(env.BASE_RPC_URL, { timeout: 15_000, retryCount: 2 }),
    }) as PublicClient;
    out.base = baseImpl({
      client,
      gachaAddresses: env.BASE_GACHA_ADDRESSES,
      revealContracts: env.BASE_REVEAL_CONTRACTS,
      cardContracts: env.BASE_CARD_CONTRACTS,
      revealWindowMinutes: env.BASE_REVEAL_WINDOW_MINUTES,
      usdc: env.USDC_CONTRACT_ADDRESS,
      chunkBlocks: env.LOG_SCAN_CHUNK_BLOCKS,
    });
  }
  if (env.ENABLED_CHAINS.includes("solana") && env.SOLANA_RPC_URL) {
    out.solana = solanaImpl({
      rpc: new SolanaRpc(env.SOLANA_RPC_URL),
      gachaAddresses: env.SOLANA_GACHA_ADDRESSES,
      usdcMint: env.SOLANA_USDC_MINT,
      maxSignaturesPerScan: env.SOLANA_MAX_SIGNATURES_PER_SCAN,
    });
  }
  cached = out;
  return out;
}

/** The implementation for a wallet's chain. Throws if that chain isn't enabled. */
export function implFor(wallet: string, services: ChainServices = chainServices()): ChainImpl {
  const chain = chainOf(wallet);
  const impl = chain ? services[chain] : undefined;
  if (!impl) throw new Error(`No chain implementation enabled for ${wallet}`);
  return impl;
}

/** Test hook. */
export function setChainServices(s: ChainServices | undefined) {
  override = s;
}
