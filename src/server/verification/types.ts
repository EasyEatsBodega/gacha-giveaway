import type { ChainKind } from "@/lib/chains";

export type Check = {
  id: string;
  label: string;
  passed: boolean;
  reason: string;
};

export type PullWindow = { start: Date; end: Date };

export const CHECK_LABELS = {
  tx_success: "Transaction exists and succeeded",
  received: "A card arrived in this wallet",
  from_gacha: "Sent by Collector Crypt's gacha",
  in_window: "Inside the giveaway's window",
} as const;

export function check(id: keyof typeof CHECK_LABELS, passed: boolean, reason: string): Check {
  return { id, label: CHECK_LABELS[id], passed, reason };
}

/** One card that arrived in the wallet in a transaction. */
export type Pull = {
  chain: ChainKind;
  txHash: string;
  /** Solana: the card's mint address. Base: "<contract>:<tokenId>". */
  cardId: string;
  fromAddress: string | null;
  checks: Check[];
  /** Every check passed. */
  qualifies: boolean;
  /** USDC the wallet paid in this transaction, split across the cards in it. Null if none visible. */
  amountUsdc: string | null;
  timestamp: Date | null;
  blockNumber: bigint | null;
};

export type TxVerification = {
  chain: ChainKind;
  txHash: string;
  wallet: string;
  /** Cards this wallet received in the transaction (empty if none). */
  pulls: Pull[];
  /** Transaction-level checks, for showing why a tx with no pulls doesn't count. */
  checks: Check[];
};

/** Reads one transaction and reports every card the wallet received in it, with checks. */
export interface PullVerifier {
  verifyTx(input: { txHash: string; wallet: string; window: PullWindow }): Promise<TxVerification>;
}

/** Finds the wallet's candidate transactions since the last scan. One implementation per chain. */
export interface PullScanner {
  scan(input: { wallet: string; window: PullWindow; cursor: string | null }): Promise<{ txHashes: string[]; cursor: string | null }>;
}

export type TransferCheckResult = {
  ok: boolean;
  reason: string;
  transfers: { cardId: string; from: string | null; to: string }[];
  cardId: string | null;
};

/** Confirms a prize card was actually delivered to the winner's wallet. */
export interface TransferVerifier {
  verifyTransfer(input: { txHash: string; expectedRecipient: string; cardId?: string | null }): Promise<TransferCheckResult>;
}

export type ChainImpl = { verifier: PullVerifier; scanner: PullScanner; transfers: TransferVerifier };
