import type { Address, Hex } from "viem";

export type Check = {
  id: string;
  label: string;
  passed: boolean;
  reason: string;
};

export type Candidate = { txHash: Hex; paidGacha: boolean };

export type PurchaseWindow = { start: Date; end: Date };

export type VerificationResult = {
  txHash: Hex;
  claimant: Address;
  checks: Check[];
  allPassed: boolean;
  /** Reporting / tier matching only. Sum of USDC transferred out of the claimant in this tx. */
  amountUsdc: string | null;
  timestamp: Date | null;
  blockNumber: bigint | null;
};

/** One implementation per chain. Each check is recorded separately so admins can see why. */
export interface PurchaseVerifier {
  verify(input: { txHash: string; claimant: string; window: PurchaseWindow }): Promise<VerificationResult>;
}

/** Finds candidate purchase transactions for a wallet. One implementation per chain. */
export interface PurchaseScanner {
  latestBlock(): Promise<bigint>;
  /** First block whose timestamp is >= `time`. */
  blockAtOrAfter(time: Date): Promise<bigint>;
  /** Last block whose timestamp is <= `time`. */
  blockAtOrBefore(time: Date): Promise<bigint>;
  /**
   * Transactions in the range where the wallet sent USDC. `paidGacha` is true when that USDC
   * went straight to a gacha contract (still true for smart-wallet purchases, where tx.to is
   * the ERC-4337 EntryPoint rather than the gacha contract).
   */
  candidateTxs(wallet: Address, fromBlock: bigint, toBlock: bigint): Promise<Candidate[]>;
}

export type TransferCheckResult = {
  ok: boolean;
  reason: string;
  transfers: { contract: Address; from: Address; to: Address; tokenId: string }[];
  tokenId: string | null;
};

/** Confirms a prize NFT was actually delivered to the expected wallet. */
export interface TransferVerifier {
  verifyTransfer(input: {
    txHash: string;
    expectedRecipient: string;
    tokenId?: string | null;
  }): Promise<TransferCheckResult>;
}
