// Client-safe helpers shared by UI and server.

export const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

export function shortAddress(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function explorerBase(chainId: number) {
  return chainId === 84532 ? "https://sepolia.basescan.org" : "https://basescan.org";
}

export function txUrl(chainId: number, hash: string) {
  return `${explorerBase(chainId)}/tx/${hash}`;
}

export function addressUrl(chainId: number, addr: string) {
  return `${explorerBase(chainId)}/address/${addr}`;
}

export const CLAIM_STATUS_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: "Pending verification",
  READY_FOR_REVIEW: "In review",
  APPROVED: "Approved",
  FULFILLED: "Card sent",
  REJECTED: "Rejected",
};
