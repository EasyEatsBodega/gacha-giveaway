// Client-safe helpers shared by UI and server.

export const EVM_TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;
/** Solana transaction signatures are 64 bytes, base58 encoded (usually 87–88 chars). */
export const SOLANA_SIG_RE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

export function shortAddress(addr: string) {
  return addr.startsWith("0x") ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}
