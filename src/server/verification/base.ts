import "server-only";
import {
  decodeEventLog,
  formatUnits,
  getAddress,
  parseAbi,
  parseAbiItem,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { normalizeAddress } from "../address";
import type {
  Candidate,
  Check,
  PurchaseScanner,
  PurchaseVerifier,
  PurchaseWindow,
  TransferCheckResult,
  TransferVerifier,
  VerificationResult,
} from "./types";

/** The subset of viem's PublicClient we use, so tests can pass fixtures. */
export type ChainReader = Pick<
  PublicClient,
  "getTransaction" | "getTransactionReceipt" | "getBlock" | "getBlockNumber" | "getLogs"
>;

export const ERC20_TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const NFT_EVENTS = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
  "event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value)",
  "event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values)",
]);

export type BaseVerifierConfig = {
  client: ChainReader;
  gachaContracts: Address[];
  /** 4-byte selectors of the pack-purchase function(s). Empty = selector not checked. */
  purchaseSelectors: string[];
  usdc: Address;
};

const LABELS = {
  tx_success: "Transaction exists and succeeded",
  payer: "Sent and paid for by this wallet",
  pack_purchase: "Pack purchase on a Collector Crypt gacha contract",
  in_window: "Inside the giveaway's purchase window",
} as const;

function check(id: keyof typeof LABELS, passed: boolean, reason: string): Check {
  return { id, label: LABELS[id], passed, reason };
}

function skipped(id: keyof typeof LABELS, why: string): Check {
  return check(id, false, `Not checked: ${why}`);
}

export class BasePurchaseVerifier implements PurchaseVerifier {
  constructor(private cfg: BaseVerifierConfig) {}

  async verify(input: { txHash: string; claimant: string; window: PurchaseWindow }): Promise<VerificationResult> {
    const txHash = input.txHash.toLowerCase() as Hex;
    const claimant = getAddress(input.claimant);
    const result: VerificationResult = {
      txHash,
      claimant,
      checks: [],
      allPassed: false,
      amountUsdc: null,
      timestamp: null,
      blockNumber: null,
    };

    // --- Check 1: exists and succeeded -------------------------------------------------------
    let tx: Awaited<ReturnType<ChainReader["getTransaction"]>>;
    let receipt: Awaited<ReturnType<ChainReader["getTransactionReceipt"]>>;
    try {
      [tx, receipt] = await Promise.all([
        this.cfg.client.getTransaction({ hash: txHash }),
        this.cfg.client.getTransactionReceipt({ hash: txHash }),
      ]);
    } catch {
      result.checks = [
        check("tx_success", false, "Transaction not found on this chain (or not yet mined)"),
        skipped("payer", "transaction not found"),
        skipped("pack_purchase", "transaction not found"),
        skipped("in_window", "transaction not found"),
      ];
      return result;
    }
    result.blockNumber = receipt.blockNumber;
    result.checks.push(
      receipt.status === "success"
        ? check("tx_success", true, `Succeeded in block ${receipt.blockNumber}`)
        : check("tx_success", false, "Transaction reverted"),
    );

    // --- Check 2: the claimant sent (and paid for) it -----------------------------------------
    // NOTE: ERC-4337 smart wallets (e.g. Coinbase Smart Wallet) submit via a bundler, so tx.from
    // is the bundler, not the user. Those purchases fail here and need an admin adjustment.
    // See OPEN_QUESTIONS.md.
    result.checks.push(
      normalizeAddress(tx.from) === claimant
        ? check("payer", true, `tx.from is ${claimant}`)
        : check("payer", false, `tx.from is ${getAddress(tx.from)}, not ${claimant}`),
    );

    // --- Check 3: it was a pack purchase ------------------------------------------------------
    result.checks.push(this.checkPackPurchase(tx.to ?? null, tx.input));

    // --- Check 4: inside the purchase window --------------------------------------------------
    try {
      const block = await this.cfg.client.getBlock({ blockNumber: receipt.blockNumber });
      const ts = new Date(Number(block.timestamp) * 1000);
      result.timestamp = ts;
      const inWindow = ts >= input.window.start && ts <= input.window.end;
      result.checks.push(
        check(
          "in_window",
          inWindow,
          inWindow
            ? `Mined ${ts.toISOString()}`
            : `Mined ${ts.toISOString()}, outside ${input.window.start.toISOString()} – ${input.window.end.toISOString()}`,
        ),
      );
    } catch {
      result.checks.push(check("in_window", false, "Could not load the block to read its timestamp"));
    }

    // --- Reporting: USDC paid by the claimant in this tx (used for tier matching) -------------
    result.amountUsdc = this.usdcPaidBy(claimant, receipt.logs);

    result.allPassed = result.checks.every((c) => c.passed);
    return result;
  }

  private checkPackPurchase(to: string | null, input: Hex): Check {
    if (!to) return check("pack_purchase", false, "Contract creation, not a purchase");
    const target = getAddress(to);
    if (!this.cfg.gachaContracts.includes(target)) {
      return check("pack_purchase", false, `Called ${target}, which is not a configured gacha contract`);
    }
    // TODO(collector-crypt): confirm the pack-purchase function selector(s) and, ideally, the
    // purchase event, then set GACHA_PURCHASE_SELECTORS. Decode pack type/price from the event
    // here if tiers should come from the contract rather than the USDC amount.
    if (this.cfg.purchaseSelectors.length === 0) {
      return check(
        "pack_purchase",
        true,
        `Called gacha contract ${target} (function not checked: GACHA_PURCHASE_SELECTORS is unset)`,
      );
    }
    const selector = input.slice(0, 10).toLowerCase();
    return this.cfg.purchaseSelectors.includes(selector)
      ? check("pack_purchase", true, `Called ${selector} on gacha contract ${target}`)
      : check("pack_purchase", false, `Called ${selector} on ${target}, which is not a pack-purchase function`);
  }

  private usdcPaidBy(claimant: Address, logs: { address: string; topics: readonly Hex[]; data: Hex }[]) {
    let total = 0n;
    let found = false;
    for (const log of logs) {
      if (normalizeAddress(log.address) !== this.cfg.usdc) continue;
      try {
        const ev = decodeEventLog({ abi: [ERC20_TRANSFER], topics: log.topics as [Hex, ...Hex[]], data: log.data });
        if (getAddress(ev.args.from) === claimant) {
          total += ev.args.value;
          found = true;
        }
      } catch {
        // Not a Transfer (e.g. Approval) — ignore.
      }
    }
    return found ? formatUnits(total, 6) : null;
  }
}

/**
 * Finds a wallet's candidate purchases by scanning USDC Transfer logs *from* the wallet,
 * then keeping transactions whose target is a gacha contract (checked again by the verifier).
 * TODO(collector-crypt): if packs can be paid with ETH or another token, add that source here.
 */
export class BaseUsdcPurchaseScanner implements PurchaseScanner {
  constructor(
    private cfg: { client: ChainReader; usdc: Address; gachaContracts: Address[]; chunkBlocks: number },
  ) {}

  latestBlock() {
    return this.cfg.client.getBlockNumber();
  }

  private async ts(n: bigint) {
    const b = await this.cfg.client.getBlock({ blockNumber: n });
    return Number(b.timestamp) * 1000;
  }

  async blockAtOrAfter(time: Date): Promise<bigint> {
    let lo = 0n;
    let hi = await this.latestBlock();
    if ((await this.ts(hi)) < time.getTime()) return hi + 1n;
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      if ((await this.ts(mid)) >= time.getTime()) hi = mid;
      else lo = mid + 1n;
    }
    return lo;
  }

  async blockAtOrBefore(time: Date): Promise<bigint> {
    const after = await this.blockAtOrAfter(new Date(time.getTime() + 1000));
    return after - 1n;
  }

  async candidateTxs(wallet: Address, fromBlock: bigint, toBlock: bigint): Promise<Candidate[]> {
    const found = new Map<Hex, boolean>();
    const step = BigInt(this.cfg.chunkBlocks);
    for (let start = fromBlock; start <= toBlock; start += step) {
      const end = start + step - 1n < toBlock ? start + step - 1n : toBlock;
      const logs = await this.cfg.client.getLogs({
        address: this.cfg.usdc,
        event: ERC20_TRANSFER,
        args: { from: wallet },
        fromBlock: start,
        toBlock: end,
      });
      for (const log of logs) {
        if (!log.transactionHash) continue;
        const hash = log.transactionHash.toLowerCase() as Hex;
        const toGacha = !!log.args.to && this.cfg.gachaContracts.includes(getAddress(log.args.to));
        found.set(hash, (found.get(hash) ?? false) || toGacha);
      }
    }
    return [...found].map(([txHash, paidGacha]) => ({ txHash, paidGacha }));
  }
}

export class BaseNftTransferVerifier implements TransferVerifier {
  constructor(private cfg: { client: ChainReader; nftContracts: Address[] }) {}

  async verifyTransfer(input: {
    txHash: string;
    expectedRecipient: string;
    tokenId?: string | null;
  }): Promise<TransferCheckResult> {
    const expected = getAddress(input.expectedRecipient);
    let receipt: Awaited<ReturnType<ChainReader["getTransactionReceipt"]>>;
    try {
      receipt = await this.cfg.client.getTransactionReceipt({ hash: input.txHash as Hex });
    } catch {
      return { ok: false, reason: "Transfer transaction not found", transfers: [], tokenId: null };
    }
    if (receipt.status !== "success") {
      return { ok: false, reason: "Transfer transaction reverted", transfers: [], tokenId: null };
    }

    const transfers: TransferCheckResult["transfers"] = [];
    for (const log of receipt.logs) {
      const contract = getAddress(log.address);
      if (this.cfg.nftContracts.length && !this.cfg.nftContracts.includes(contract)) continue;
      // ERC-20 Transfer has 3 topics; ERC-721 Transfer has 4 (tokenId indexed).
      if (log.topics.length !== 4) continue;
      try {
        const ev = decodeEventLog({ abi: NFT_EVENTS, topics: log.topics as [Hex, ...Hex[]], data: log.data });
        if (ev.eventName === "Transfer") {
          transfers.push({ contract, from: ev.args.from, to: ev.args.to, tokenId: ev.args.tokenId.toString() });
        } else if (ev.eventName === "TransferSingle") {
          transfers.push({ contract, from: ev.args.from, to: ev.args.to, tokenId: ev.args.id.toString() });
        } else {
          for (const id of ev.args.ids)
            transfers.push({ contract, from: ev.args.from, to: ev.args.to, tokenId: id.toString() });
        }
      } catch {
        // not an NFT transfer
      }
    }

    const relevant = input.tokenId ? transfers.filter((t) => t.tokenId === input.tokenId) : transfers;
    if (relevant.length === 0) {
      return {
        ok: false,
        reason: input.tokenId
          ? `No transfer of token ${input.tokenId} in this transaction`
          : "No NFT transfer found in this transaction",
        transfers,
        tokenId: null,
      };
    }
    const wrong = relevant.filter((t) => getAddress(t.to) !== expected);
    if (wrong.length > 0) {
      return {
        ok: false,
        reason: `NFT went to ${wrong.map((t) => t.to).join(", ")}, not the winner's wallet ${expected}`,
        transfers,
        tokenId: null,
      };
    }
    const ids = [...new Set(relevant.map((t) => t.tokenId))];
    return {
      ok: true,
      reason: `Token ${ids.join(", ")} delivered to ${expected}`,
      transfers,
      tokenId: ids.length === 1 ? ids[0]! : (input.tokenId ?? null),
    };
  }
}
