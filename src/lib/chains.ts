// Client-safe chain helpers. A wallet's chain is decided by its address format.
import bs58 from "bs58";
import { getAddress, isAddress } from "viem";

export type ChainKind = "solana" | "base";

export const CHAIN_LABEL: Record<ChainKind, string> = { solana: "Solana", base: "Base" };

export function isSolanaAddress(s: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try {
    return bs58.decode(s).length === 32;
  } catch {
    return false;
  }
}

/** Which chain an address belongs to, or null if it isn't a valid address on any. */
export function chainOf(address: string): ChainKind | null {
  const a = address.trim();
  if (isAddress(a, { strict: false })) return "base";
  if (isSolanaAddress(a)) return "solana";
  return null;
}

/** EVM addresses are EIP-55 checksummed; Solana addresses are case-sensitive and kept as-is. */
export function normalizeAnyAddress(address: string): { chain: ChainKind; address: string } | null {
  const a = address.trim();
  const chain = chainOf(a);
  if (!chain) return null;
  return { chain, address: chain === "base" ? getAddress(a) : a };
}

export type ExplorerConfig = { baseChainId: number; solanaCluster: "mainnet" | "devnet" };

export function txUrl(chain: ChainKind, hash: string, cfg: ExplorerConfig) {
  if (chain === "solana") return `https://solscan.io/tx/${hash}${cfg.solanaCluster === "devnet" ? "?cluster=devnet" : ""}`;
  return `${cfg.baseChainId === 84532 ? "https://sepolia.basescan.org" : "https://basescan.org"}/tx/${hash}`;
}

export function addressUrl(chain: ChainKind, address: string, cfg: ExplorerConfig) {
  if (chain === "solana") return `https://solscan.io/account/${address}${cfg.solanaCluster === "devnet" ? "?cluster=devnet" : ""}`;
  return `${cfg.baseChainId === 84532 ? "https://sepolia.basescan.org" : "https://basescan.org"}/address/${address}`;
}
