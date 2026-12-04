import "server-only";
import {
  decodeAbiParameters,
  formatUnits,
  getAddress,
  keccak256,
  pad,
  toBytes,
  toEventSelector,
  toHex,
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

/**
 * Collector Crypt's Base gacha, as observed on mainnet (December 2026). A pull is two transactions:
 *
 * 1. Purchase: the buyer calls the gacha contract (BASE_GACHA_ADDRESSES), paying USDC. It emits
 *    PURCHASE(address indexed buyer, address indexed token, uint256 amount, string orderId).
 *    No card moves in this transaction.
 * 2. Delivery, about a minute later: Collector Crypt mints the card (ERC-721 on BASE_CARD_CONTRACTS)
 *    to the buyer, and a reveal contract (BASE_REVEAL_CONTRACTS) emits
 *    CARD_REVEALED(bytes32 indexed keccak256(orderId), address indexed recipient, uint256 tokenId, bytes32).
 *
 * The order ID's hash links the two. The event names aren't published, so we match on their topic
 * hashes. Selling a card back to the gacha later is a separate transaction and doesn't undo the pull.
 */
export const TOPIC_PURCHASE = "0xf438e2c4a3356a8b7d1d49f07f1c48399c11eb019c9fa7343bacc0371dade022" as Hex;
export const TOPIC_CARD_REVEALED = "0x49b0a4e65056256e09083a79dfcad263194d397ad3dba29e496366213812438b" as Hex;

export type BaseConfig = {
  client: ChainReader;
  /** Gacha contracts that take pack payments and emit the purchase event. */
  gachaAddresses: Address[];
  /** Contracts that emit the card-revealed event when a purchased card is delivered. */
  revealContracts: Address[];
  /** If non-empty, only NFTs from these contracts count as delivered cards. */
  cardContracts: Address[];
  usdc: Address;
  chunkBlocks?: number;
  /** Longest gap, in minutes, between a purchase and its card's delivery. */
  revealWindowMinutes?: number;
  /** How many eth_getLogs chunks a scan runs at once. */
  scanConcurrency?: number;
};

type Receipt = Awaited<ReturnType<ChainReader["getTransactionReceipt"]>>;
type PurchaseLog = { txHash: Hex; blockNumber: bigint; gacha: Address; buyer: Address; token: Address; amount: bigint; orderId: string; orderHash: Hex };
type RevealLog = { txHash: Hex; blockNumber: bigint; orderHash: Hex; recipient: Address; tokenId: bigint };

const DEFAULT_REVEAL_WINDOW_MINUTES = 60;

/**
 * Seconds per block, measured from the chain rather than assumed: Base has changed its block time
 * before (2s, then 200ms). Memoized per client for the life of the process.
 */
const blockTimes = new WeakMap<object, Promise<number>>();
export function secondsPerBlock(client: ChainReader): Promise<number> {
  let hit = blockTimes.get(client);
  if (!hit) {
    hit = (async () => {
      const head = await client.getBlockNumber();
      const span = head > 10_000n ? 10_000n : head;
      if (span === 0n) return 2;
      const [a, b] = await Promise.all([client.getBlock({ blockNumber: head - span }), client.getBlock({ blockNumber: head })]);
      return Math.max(0.05, Number(b.timestamp - a.timestamp) / Number(span));
    })();
    hit.catch(() => blockTimes.delete(client));
    blockTimes.set(client, hit);
  }
  return hit;
}

async function revealWindowBlocks(cfg: BaseConfig) {
  const minutes = cfg.revealWindowMinutes ?? DEFAULT_REVEAL_WINDOW_MINUTES;
  return BigInt(Math.ceil((minutes * 60) / (await secondsPerBlock(cfg.client))));
}

function parsePurchase(log: RawLog & { blockNumber?: bigint | Hex | null }, gachas: Address[]): PurchaseLog | null {
  if (log.topics[0] !== TOPIC_PURCHASE || log.topics.length !== 3) return null;
  const gacha = getAddress(log.address);
  if (!gachas.includes(gacha)) return null;
  try {
    const [amount, orderId] = decodeAbiParameters([{ type: "uint256" }, { type: "string" }], log.data);
    return {
      txHash: (log.transactionHash ?? "0x").toLowerCase() as Hex,
      blockNumber: BigInt(log.blockNumber ?? 0),
      gacha,
      buyer: topicAddr(log.topics[1]!),
      token: topicAddr(log.topics[2]!),
      amount,
      orderId,
      orderHash: keccak256(toBytes(orderId)),
    };
  } catch {
    return null;
  }
}

function parseReveal(log: RawLog & { blockNumber?: bigint | Hex | null }, reveals: Address[]): RevealLog | null {
  if (log.topics[0] !== TOPIC_CARD_REVEALED || log.topics.length !== 3) return null;
  if (!reveals.includes(getAddress(log.address))) return null;
  try {
    const [tokenId] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], log.data);
    return {
      txHash: (log.transactionHash ?? "0x").toLowerCase() as Hex,
      blockNumber: BigInt(log.blockNumber ?? 0),
      orderHash: log.topics[1]!.toLowerCase() as Hex,
      recipient: topicAddr(log.topics[2]!),
      tokenId,
    };
  } catch {
    return null;
  }
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export class BasePullVerifier implements PullVerifier {
  constructor(private cfg: BaseConfig) {}

  private async getLogs(filter: { address: Address[]; topics: (Hex | Hex[] | null)[]; fromBlock: bigint; toBlock: bigint | "latest" }) {
    return (await this.cfg.client.request({
      method: "eth_getLogs",
      params: [{ address: filter.address, topics: filter.topics, fromBlock: toHex(filter.fromBlock), toBlock: filter.toBlock === "latest" ? "latest" : toHex(filter.toBlock) }],
    } as never)) as (RawLog & { blockNumber: Hex })[];
  }

  /** Accepts either the purchase transaction or the card-delivery transaction. */
  async verifyTx({ txHash, wallet, window }: { txHash: string; wallet: string; window: PullWindow }): Promise<TxVerification> {
    const hash = txHash.toLowerCase() as Hex;
    const me = getAddress(wallet);
    const base = { chain: "base" as const, txHash: hash, wallet: me };

    let receipt: Receipt;
    try {
      receipt = await this.cfg.client.getTransactionReceipt({ hash });
    } catch {
      return { ...base, pulls: [], checks: [check("tx_success", false, "Transaction not found on Base (or not yet confirmed)")] };
    }
    if (receipt.status !== "success") return { ...base, pulls: [], checks: [check("tx_success", false, "Transaction reverted")] };
    const ok = check("tx_success", true, `Succeeded in block ${receipt.blockNumber}`);
    const logs = (receipt.logs as RawLog[]).map((l) => ({ ...l, transactionHash: hash, blockNumber: receipt.blockNumber }));
    const fail = (reason: string) => ({ ...base, pulls: [], checks: [ok, check("received", false, reason)] });

    const purchases = logs.map((l) => parsePurchase(l, this.cfg.gachaAddresses)).filter((p): p is PurchaseLog => !!p);
    if (purchases.length) {
      const mine = purchases.filter((p) => p.buyer === me);
      if (!mine.length) return fail("This pack was bought by a different wallet");
      const pairs = await Promise.all(mine.map(async (p) => ({ purchase: p, reveal: await this.findReveal(p, me) })));
      const delivered = pairs.filter((x): x is { purchase: PurchaseLog; reveal: RevealLog } => !!x.reveal);
      if (!delivered.length) return fail("The card for this pack hasn't been delivered yet. Try again in a few minutes.");
      return { ...base, pulls: await Promise.all(delivered.map((x) => this.toPull(x.purchase, x.reveal, me, window, receipt))), checks: [ok] };
    }

    const reveals = logs.map((l) => parseReveal(l, this.cfg.revealContracts)).filter((r): r is RevealLog => !!r);
    if (reveals.length) {
      const mine = reveals.filter((r) => r.recipient === me);
      if (!mine.length) return fail("No card arrived in this wallet in this transaction");
      const pulls: Pull[] = [];
      for (const r of mine) {
        const purchase = await this.findPurchase(r, me);
        if (purchase) pulls.push(await this.toPull(purchase, r, me, window, null, receipt));
        else
          pulls.push({
            chain: "base", txHash: hash, cardId: `reveal:${r.tokenId}`, fromAddress: null, qualifies: false,
            amountUsdc: null, timestamp: null, blockNumber: receipt.blockNumber,
            checks: [ok, check("received", true, `Card #${r.tokenId} delivered`), check("from_gacha", false, "No pack purchase by this wallet matches this card")],
          });
      }
      return { ...base, pulls, checks: [ok] };
    }

    return fail("Not a Collector Crypt pack purchase or card delivery");
  }

  private async findReveal(p: PurchaseLog, me: Address): Promise<RevealLog | null> {
    const [head, span] = await Promise.all([this.cfg.client.getBlockNumber(), revealWindowBlocks(this.cfg)]);
    // "latest" rather than a number near the head: load-balanced RPCs can be a few blocks apart.
    const to = p.blockNumber + span < head ? p.blockNumber + span : ("latest" as const);
    const logs = await this.getLogs({ address: this.cfg.revealContracts, topics: [TOPIC_CARD_REVEALED, p.orderHash], fromBlock: p.blockNumber, toBlock: to });
    return logs.map((l) => parseReveal(l, this.cfg.revealContracts)).find((r) => r && r.recipient === me) ?? null;
  }

  private async findPurchase(r: RevealLog, me: Address): Promise<PurchaseLog | null> {
    const span = await revealWindowBlocks(this.cfg);
    const from = r.blockNumber > span ? r.blockNumber - span : 0n;
    const logs = await this.getLogs({ address: this.cfg.gachaAddresses, topics: [TOPIC_PURCHASE, pad(me)], fromBlock: from, toBlock: r.blockNumber });
    return logs.map((l) => parsePurchase(l, this.cfg.gachaAddresses)).find((p) => p && p.orderHash === r.orderHash && p.buyer === me) ?? null;
  }

  private async toPull(p: PurchaseLog, r: RevealLog, me: Address, window: PullWindow, purchaseReceipt: Receipt | null, revealReceipt?: Receipt): Promise<Pull> {
    // Confirm the card itself was minted or sent to this wallet in the delivery transaction.
    let delivery: Receipt | null = revealReceipt ?? null;
    if (!delivery) {
      try {
        delivery = await this.cfg.client.getTransactionReceipt({ hash: r.txHash });
      } catch {
        delivery = null;
      }
    }
    const card = delivery
      ? nftTransfers(delivery.logs as RawLog[], this.cfg.cardContracts).find((t) => t.to === me && t.tokenId === r.tokenId.toString())
      : undefined;
    const received = card
      ? check("received", true, `Card #${r.tokenId} (${short(card.contract)}) delivered in ${short(r.txHash)}`)
      : check("received", false, `Card #${r.tokenId} was revealed but no matching NFT reached this wallet`);

    const isUsdc = p.token === this.cfg.usdc;
    const price = isUsdc ? `$${formatUnits(p.amount, 6)} ` : "";
    const fromGacha = check("from_gacha", true, `Bought a ${price}pack from the gacha (${short(p.gacha)}), order ${p.orderId}`);

    let timestamp: Date | null = null;
    let windowCheck: Check;
    try {
      const block = await this.cfg.client.getBlock({ blockNumber: p.blockNumber });
      timestamp = new Date(Number(block.timestamp) * 1000);
      const inside = timestamp >= window.start && timestamp <= window.end;
      windowCheck = check("in_window", inside, inside ? `Bought at ${timestamp.toISOString()}` : `Bought at ${timestamp.toISOString()}, outside ${window.start.toISOString()} – ${window.end.toISOString()}`);
    } catch {
      windowCheck = check("in_window", false, "Could not load the block to read its timestamp");
    }

    const succeeded = purchaseReceipt ? check("tx_success", purchaseReceipt.status === "success", `Purchase succeeded in block ${p.blockNumber}`) : check("tx_success", true, `Purchase succeeded in block ${p.blockNumber}`);
    const checks = [succeeded, received, fromGacha, windowCheck];
    return {
      chain: "base",
      txHash: p.txHash,
      cardId: card ? `${card.contract}:${card.tokenId}` : `reveal:${r.tokenId}`,
      fromAddress: p.gacha,
      checks,
      qualifies: checks.every((c) => c.passed),
      amountUsdc: isUsdc ? formatUnits(p.amount, 6) : null,
      timestamp,
      blockNumber: p.blockNumber,
    };
  }
}

/**
 * Finds the wallet's card deliveries (card-revealed events naming it) with eth_getLogs. Scanning
 * deliveries rather than purchases means a pull shows up once its card exists, so a scan right
 * after buying never skips past a pack whose card is still on its way. Cursor = last block scanned.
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
    const head = await this.cfg.client.getBlockNumber();
    const headTs = await this.ts(head);
    if (headTs < key) return head + 1n;
    // Estimate from the head using the measured block time, then search a small bracket around the
    // estimate. That avoids reading ancient blocks, which many RPCs only serve from archive nodes.
    const spb = await secondsPerBlock(this.cfg.client);
    const back = BigInt(Math.floor((headTs - key) / 1000 / spb));
    const guess = back < head ? head - back : 0n;
    const slack = BigInt(Math.ceil(600 / spb)); // ±10 minutes of blocks
    let lo = guess > slack ? guess - slack : 0n;
    let hi = guess + slack < head ? guess + slack : head;
    if ((lo > 0n && (await this.ts(lo)) >= key) || (await this.ts(hi)) < key) {
      lo = 0n;
      hi = head;
    }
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
    // Stay a minute behind the head: load-balanced RPCs can disagree about the newest block, and a
    // range past one server's head is rejected. The next scan picks up the rest.
    const [head, spb] = await Promise.all([this.cfg.client.getBlockNumber(), secondsPerBlock(this.cfg.client)]);
    const lag = BigInt(Math.ceil(60 / spb));
    const latest = head > lag ? head - lag : 0n;
    const start = cursor !== null ? BigInt(cursor) + 1n : await this.blockAtOrAfter(window.start);
    // A pack bought just before the window ends gets its card a little later, so read past the end.
    const grace = await revealWindowBlocks(this.cfg);
    const end = window.end.getTime() < Date.now() ? (await this.blockAtOrAfter(new Date(window.end.getTime() + 1000))) - 1n + grace : latest;
    const to = end < latest ? end : latest;
    if (start > to) return { txHashes: [], cursor: cursor ?? (start - 1n).toString() };

    const step = BigInt(this.cfg.chunkBlocks ?? 50_000);
    const chunks: [bigint, bigint][] = [];
    for (let s = start; s <= to; s += step) chunks.push([s, s + step - 1n < to ? s + step - 1n : to]);
    const hashes = new Set<string>();
    const concurrency = this.cfg.scanConcurrency ?? 4;
    for (let i = 0; i < chunks.length; i += concurrency) {
      const batch = await Promise.all(
        chunks.slice(i, i + concurrency).map(
          ([s, e]) =>
            this.cfg.client.request({
              method: "eth_getLogs",
              params: [{ address: this.cfg.revealContracts, fromBlock: toHex(s), toBlock: toHex(e), topics: [TOPIC_CARD_REVEALED, null, pad(me)] }],
            } as never) as Promise<RawLog[]>,
        ),
      );
      for (const logs of batch) for (const l of logs) if (l.transactionHash) hashes.add(l.transactionHash.toLowerCase());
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
