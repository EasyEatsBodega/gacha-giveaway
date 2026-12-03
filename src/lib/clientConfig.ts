// Public, build-time config for the browser (set in next.config.ts from the server env).
import type { ChainKind, ExplorerConfig } from "./chains";

export const CLIENT_CONFIG: ExplorerConfig & { chains: ChainKind[] } = {
  chains: (process.env.NEXT_PUBLIC_ENABLED_CHAINS ?? "solana").split(",").map((s) => s.trim()).filter(Boolean) as ChainKind[],
  baseChainId: Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 8453),
  solanaCluster: process.env.NEXT_PUBLIC_SOLANA_CLUSTER === "devnet" ? "devnet" : "mainnet",
};
