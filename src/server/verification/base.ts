import "server-only";
import {
  decodeAbiParameters,
  formatUnits,
  getAddress,
  pad,
  toEventSelector,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { check, type Check, type Pull, type PullScanner, type PullVerifier, type PullWindow, type TransferCheckResult, type TransferVerifier, type TxVerification } from "./types";

/** The subset of viem's PublicClient we use, so tests can pass fixtures. */
export type ChainReader = Pick<PublicClient, "getTransaction" | "getTransactionReceipt" | "getBlock" | "getBlockNumber" | "request">;

export const TOPIC_TRANSFER = toEventSelector("Transfer(address,address,uint256)"); // ERC-20 and ERC-721
export const TOPIC_TRANSFER_SINGLE = toEventSelector("TransferSingle(address,address,address,uint256,uint256)");
export const TOPIC_TRANSFER_BATCH = toEventSelector("TransferBatch(address,address,address,uint256[],uint256[])");

type RawLog = { address: string; topics: readonly Hex[]; data: Hex; transactionHash?: Hex | null };
type NftTransfer = { contract: Address; from: Address; to: Address; tokenId: string };

const topicAddr = (t: Hex) => getAddress(`0x${t.slice(26)}`);

/** ERC-721 and ERC-1155 transfers in a receipt. ERC-20 Transfers (3 topics) are skipped. */
export function nftTransfers(logs: readonly RawLog[], onlyContracts: Address[] = []): NftTransfer[] {
  const out: NftTransfer[] = [];
  for (const log of logs) {
    const contract = getAddress(log.address);
    if (onlyContracts.length && !onlyContracts.includes(contract)) continue;
    const [sig] = log.topics;
    try {
      if (sig === TOPIC_TRANSFER && log.topics.length === 4) {
        out.push({ contract, from: topicAddr(log.topics[1]!), to: topicAddr(log.topics[2]!), tokenId: BigInt(log.topics[3]!).toString() });
      } else if (sig === TOPIC_TRANSFER_SINGLE && log.topics.length === 4) {
        const [id] = decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], log.data);
        out.push({ contract, from: topicAddr(log.topics[2]!), to: topicAddr(log.topics[3]!), tokenId: id.toString() });
      } else if (sig === TOPIC_TRANSFER_BATCH && log.topics.length === 4) {
        const [ids] = decodeAbiParameters([{ type: "uint256[]" }, { type: "uint256[]" }], log.data);
        for (const id of ids) out.push({ contract, from: topicAddr(log.topics[2]!), to: topicAddr(log.topics[3]!), tokenId: id.toString() });
      }
    } catch {
      // malformed log; ignore
    }
  }
  return out;
}

export type BaseConfig = {
  client: ChainReader;
  /** Addresses that send cards on a pull, or gacha contracts that mint them directly. */
  gachaAddresses: Address[];
  /** If non-empty, only NFTs from these contracts count. */
  cardContracts: Address[];
  usdc: Address;
  chunkBlocks?: number;
};

export class BasePullVerifier implements PullVerifier {
  constructor(private cfg: BaseConfig) {}

  async verifyTx({ txHash, wallet, window }: { txHash: string; wallet: string; window: PullWindow }): Promise<TxVerification> {
    const hash = txHash.toLowerCase() as Hex;
    const me = getAddress(wallet);
    const base = { chain: "base" as const, txHash: hash, wallet: me };

    let tx: Awaited<ReturnType<ChainReader["getTransaction"]>>;
    let receipt: Awaited<ReturnType<ChainReader["getTransactionReceipt"]>>;
    try {
      [tx, receipt] = await Promise.all([this.cfg.client.getTransaction({ hash }), this.cfg.client.getTransactionReceipt({ hash })]);
    } catch {
      return { ...base, pulls: [], checks: [check("tx_success", false, "Transaction not found on Base (or not yet confirmed)")] };
    }

    const success = receipt.status === "success"
      ? check("tx_success", true, `Succeeded in block ${receipt.blockNumber}`)
      : check("tx_success", false, "Transaction reverted");

    let timestamp: Date | null = null;
    let windowCheck: Check;
    try {
      const block = await this.cfg.client.getBlock({ blockNumber: receipt.blockNumber });
      timestamp = new Date(Number(block.timestamp) * 1000);
      const ok = timestamp >= window.start && timestamp <= window.end;
      windowCheck = check("in_window", ok, ok ? `At ${timestamp.toISOString()}` : `At ${timestamp.toISOString()}, outside ${window.start.toISOString()} – ${window.end.toISOString()}`);
    } catch {
      windowCheck = check("in_window", false, "Could not load the block to read its timestamp");
    }

    const received = nftTransfers(receipt.logs as RawLog[], this.cfg.cardContracts).filter((t) => t.to === me);
    if (received.length === 0) {
      return { ...base, pulls: [], checks: [success, check("received", false, "No card arrived in this wallet in this transaction"), windowCheck] };
    }

    // TODO(collector-crypt): confirm how a Base pull looks: a transfer from a vault address, or a
    // mint by the gacha contract. Both are accepted here, driven by BASE_GACHA_ADDRESSES.
    const calledGacha = !!tx.to && this.cfg.gachaAddresses.includes(getAddress(tx.to));
    const usdcEach = this.usdcPaid(me, receipt.logs as RawLog[], received.length);
    const pulls: Pull[] = received.map((t) => {
      const fromGacha =
        this.cfg.gachaAddresses.includes(t.from)
          ? check("from_gacha", true, `Sent by gacha address ${t.from}`)
          : t.from === zeroAddress && (calledGacha || this.cfg.gachaAddresses.includes(t.contract))
            ? check("from_gacha", true, `Minted in a call to the gacha (${tx.to})`)
            : check("from_gacha", false, `Came from ${t.from}, which is not a Collector Crypt gacha address`);
      const checks = [success, check("received", true, `Token ${t.tokenId} of ${t.contract}`), fromGacha, windowCheck];
      return {
        chain: "base",
        txHash: hash,
        cardId: `${t.contract}:${t.tokenId}`,
        fromAddress: t.from,
        checks,
        qualifies: checks.every((c) => c.passed),
        amountUsdc: usdcEach,
        timestamp,
        blockNumber: receipt.blockNumber,
      };
    });
    return { ...base, pulls, checks: [success, windowCheck] };
  }

  /** USDC sent by the wallet in this tx, split evenly across the cards received. */
  private usdcPaid(me: Address, logs: readonly RawLog[], cards: number) {
    let total = 0n;
    for (const l of logs) {
      if (getAddress(l.address) !== this.cfg.usdc || l.topics[0] !== TOPIC_TRANSFER || l.topics.length !== 3) continue;
      if (topicAddr(l.topics[1]!) !== me) continue;
      try {
        total += decodeAbiParameters([{ type: "uint256" }], l.data)[0];
      } catch {}
    }
    return total > 0n ? formatUnits(total / BigInt(cards), 6) : null;
  }
}

/**
 * Finds transactions where an NFT arrived in the wallet from a gacha address (or was minted to
 * it), using eth_getLogs with topic filters. Cursor = last block scanned.
 */
export class BasePullScanner implements PullScanner {
  private blockMemo = new Map<number, bigint>();

  constructor(private cfg: BaseConfig) {}

  private async ts(n: bigint) {
    const b = await this.cfg.client.getBlock({ blockNumber: n });
    return Number(b.timestamp) * 1000;
  }

  /** First block whose timestamp is >= `time` (memoized per instance). */
  async blockAtOrAfter(time: Date): Promise<bigint> {
    const key = time.getTime();
    const hit = this.blockMemo.get(key);
    if (hit !== undefined) return hit;
    let lo = 0n;
    let hi = await this.cfg.client.getBlockNumber();
    if ((await this.ts(hi)) < key) return hi + 1n;
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      if ((await this.ts(mid)) >= key) hi = mid;
      else lo = mid + 1n;
    }
    this.blockMemo.set(key, lo);
    return lo;
  }

  async scan({ wallet, window, cursor }: { wallet: string; window: PullWindow; cursor: string | null }) {
    const me = getAddress(wallet);
    const latest = await this.cfg.client.getBlockNumber();
    const start = cursor !== null ? BigInt(cursor) + 1n : await this.blockAtOrAfter(window.start);
    const end = window.end.getTime() < Date.now() ? (await this.blockAtOrAfter(new Date(window.end.getTime() + 1000))) - 1n : latest;
    const to = end < latest ? end : latest;
    if (start > to) return { txHashes: [], cursor: cursor ?? (start - 1n).toString() };

    const froms = [...this.cfg.gachaAddresses, zeroAddress].map((a) => pad(a));
    const topicSets: (Hex | Hex[] | null)[][] = [
      [TOPIC_TRANSFER, froms, pad(me)],
      [TOPIC_TRANSFER_SINGLE, null, froms, pad(me)],
      [TOPIC_TRANSFER_BATCH, null, froms, pad(me)],
    ];
    const hashes = new Set<string>();
    const step = BigInt(this.cfg.chunkBlocks ?? 10_000);
    for (let s = start; s <= to; s += step) {
      const e = s + step - 1n < to ? s + step - 1n : to;
      for (const topics of topicSets) {
        const logs = (await this.cfg.client.request({
          method: "eth_getLogs",
          params: [{ fromBlock: toHex(s), toBlock: toHex(e), topics, ...(this.cfg.cardContracts.length ? { address: this.cfg.cardContracts } : {}) }],
        } as never)) as RawLog[];
        for (const l of logs) if (l.transactionHash && l.topics.length === 4) hashes.add(l.transactionHash.toLowerCase());
      }
    }
    return { txHashes: [...hashes], cursor: to.toString() };
  }
}

export class BaseTransferVerifier implements TransferVerifier {
  constructor(private cfg: BaseConfig) {}

  async verifyTransfer(input: { txHash: string; expectedRecipient: string; cardId?: string | null }): Promise<TransferCheckResult> {
    const expected = getAddress(input.expectedRecipient);
    let receipt: Awaited<ReturnType<ChainReader["getTransactionReceipt"]>>;
    try {
      receipt = await this.cfg.client.getTransactionReceipt({ hash: input.txHash as Hex });
    } catch {
      return { ok: false, reason: "Transfer transaction not found on Base", transfers: [], cardId: null };
    }
    if (receipt.status !== "success") return { ok: false, reason: "Transfer transaction reverted", transfers: [], cardId: null };

    const transfers = nftTransfers(receipt.logs as RawLog[], this.cfg.cardContracts).map((t) => ({
      cardId: `${t.contract}:${t.tokenId}`,
      tokenId: t.tokenId,
      from: t.from as string,
      to: t.to as string,
    }));
    const wanted = input.cardId ? transfers.filter((t) => t.cardId === input.cardId || t.tokenId === input.cardId) : transfers;
    const shown = transfers.map(({ cardId, from, to }) => ({ cardId, from, to }));
    if (!wanted.length) {
      return { ok: false, reason: input.cardId ? `No transfer of ${input.cardId} in this transaction` : "No NFT transfer found in this transaction", transfers: shown, cardId: null };
    }
    const wrong = wanted.filter((t) => getAddress(t.to) !== expected);
    if (wrong.length) {
      return { ok: false, reason: `Card went to ${wrong.map((t) => t.to).join(", ")}, not the winner's wallet ${expected}`, transfers: shown, cardId: null };
    }
    const ids = [...new Set(wanted.map((t) => t.cardId))];
    return { ok: true, reason: `${ids.join(", ")} delivered to ${expected}`, transfers: shown, cardId: ids.length === 1 ? ids[0]! : (input.cardId ?? null) };
  }
}
