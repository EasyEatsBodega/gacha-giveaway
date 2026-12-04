/**
 * In-memory Base chain. Pulls are built in the shape of real Collector Crypt pulls captured on Base
 * mainnet in December 2026: a purchase tx that pays the gacha and emits the purchase event with an
 * order ID, then a separate delivery tx that mints the card and emits the card-revealed event keyed
 * by keccak256(orderId). Wallets and hashes here are made up.
 */
import { encodeAbiParameters, getAddress, keccak256, pad, parseUnits, toBytes, toHex, zeroAddress, type Address, type Hex } from "viem";
import type { ChainReader } from "@/server/verification/base";
import { TOPIC_CARD_REVEALED, TOPIC_PURCHASE, TOPIC_TRANSFER, TOPIC_TRANSFER_SINGLE } from "@/server/verification/base";
import { BASE_GACHA, BASE_REVEAL, NFT, USDC } from "../test-env";

export const BUYER = getAddress("0x00000000000000000000000000000000000000b1");
export const OTHER = getAddress("0x00000000000000000000000000000000000000b2");
export const TREASURY = getAddress("0x00000000000000000000000000000000000000c1");
/** A token that isn't USDC, for purchases with no USD price. */
export const OTHER_TOKEN = getAddress("0x00000000000000000000000000000000000000d1");
/** Collector Crypt's account that submits card deliveries (via the ERC-4337 EntryPoint). */
export const ENTRYPOINT = getAddress("0x0000000071727De22E5E9d8BAf0edAc6f37da032");
export { BASE_GACHA };

const GENESIS = Date.parse("2026-12-01T00:00:00Z") / 1000;
/** The fake chain makes a block every 2 seconds (real Base is 200ms; the code measures it). */
export const blockAt = (iso: string) => BigInt((Date.parse(iso) / 1000 - GENESIS) / 2);
/** Scans stop this many blocks (one minute) behind the head. */
export const HEAD_LAG = 30n;
const tsOf = (n: bigint) => BigInt(GENESIS) + n * 2n;

export type Log = { address: Address; topics: Hex[]; data: Hex };

export function usdcTransfer(from: Address, to: Address, usdc: string): Log {
  return { address: USDC, topics: [TOPIC_TRANSFER, pad(from), pad(to)], data: encodeAbiParameters([{ type: "uint256" }], [parseUnits(usdc, 6)]) };
}

export function nft721(from: Address, to: Address, tokenId: bigint, contract: Address = NFT): Log {
  return { address: contract, topics: [TOPIC_TRANSFER, pad(from), pad(to), pad(toHex(tokenId))], data: "0x" };
}

export function nft1155(from: Address, to: Address, id: bigint, contract: Address = NFT): Log {
  return {
    address: contract,
    topics: [TOPIC_TRANSFER_SINGLE, pad(TREASURY), pad(from), pad(to)],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [id, 1n]),
  };
}

export function purchaseLog(gacha: Address, buyer: Address, token: Address, amount: bigint, orderId: string): Log {
  return {
    address: gacha,
    topics: [TOPIC_PURCHASE, pad(buyer), pad(token)],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "string" }], [amount, orderId]),
  };
}

export function revealLog(orderId: string, recipient: Address, tokenId: bigint, contract: Address = getAddress(BASE_REVEAL)): Log {
  return {
    address: contract,
    topics: [TOPIC_CARD_REVEALED, keccak256(toBytes(orderId)), pad(recipient)],
    data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [tokenId, keccak256(toBytes(`seed-${orderId}`))]),
  };
}

type FakeTx = { hash: Hex; from: Address; to: Address | null; status: "success" | "reverted"; blockNumber: bigint; logs: Log[] };

let counter = 0;
export function txHash(): Hex {
  counter += 1;
  return pad(`0x${counter.toString(16)}`, { size: 32 });
}

export class FakeBase {
  txs = new Map<string, FakeTx>();
  head = blockAt("2026-12-31T00:00:00Z");
  getLogsCalls: { fromBlock: bigint; toBlock: bigint }[] = [];

  add(tx: Partial<FakeTx> & { from: Address }): FakeTx {
    const full: FakeTx = {
      hash: tx.hash ?? txHash(),
      from: tx.from,
      to: tx.to === undefined ? TREASURY : tx.to,
      status: tx.status ?? "success",
      blockNumber: tx.blockNumber ?? blockAt("2026-12-10T12:00:00Z"),
      logs: tx.logs ?? [],
    };
    this.txs.set(full.hash.toLowerCase(), full);
    return full;
  }

  /**
   * A pull: `to` buys a pack from the gacha, and (unless `deliver: false`) the card is minted to
   * them about a minute later in a separate delivery tx. Returns the purchase tx, plus the delivery.
   * Without `usdc` the pack is paid in another token, so it has no USD price.
   */
  pull(opts: { to?: Address; gacha?: Address; tokenId?: bigint; usdc?: string; at?: string; status?: "success" | "reverted"; deliver?: boolean; deliverTo?: Address } = {}) {
    const to = opts.to ?? BUYER;
    const gacha = opts.gacha ?? getAddress(BASE_GACHA);
    const id = opts.tokenId ?? BigInt(counter + 1000);
    const orderId = `wave-test-${counter + 1}-${id}`;
    const token = opts.usdc ? getAddress(USDC) : OTHER_TOKEN;
    const amount = opts.usdc ? parseUnits(opts.usdc, 6) : 10n ** 18n;
    const blockNumber = opts.at ? blockAt(opts.at) : blockAt("2026-12-10T12:00:00Z");
    const logs = [opts.usdc ? usdcTransfer(to, gacha, opts.usdc) : { ...usdcTransfer(to, gacha, "1"), address: OTHER_TOKEN }, purchaseLog(gacha, to, token, amount, orderId)];
    const purchase = this.add({ from: to, to: gacha, status: opts.status, blockNumber, logs });
    let delivery: FakeTx | null = null;
    if (opts.deliver !== false && purchase.status === "success") {
      const recipient = opts.deliverTo ?? to;
      delivery = this.add({ from: TREASURY, to: ENTRYPOINT, blockNumber: blockNumber + 30n, logs: [nft721(zeroAddress, recipient, id), revealLog(orderId, recipient, id)] });
    }
    return { ...purchase, delivery, tokenId: id, orderId };
  }

  private find(hash: Hex) {
    const t = this.txs.get(hash.toLowerCase());
    if (!t) throw new Error("TransactionNotFoundError");
    return t;
  }

  reader(): ChainReader {
    const self = this;
    return {
      async getTransaction({ hash }: { hash: Hex }) {
        const t = self.find(hash);
        return { hash: t.hash, from: t.from, to: t.to, blockNumber: t.blockNumber };
      },
      async getTransactionReceipt({ hash }: { hash: Hex }) {
        const t = self.find(hash);
        return { transactionHash: t.hash, status: t.status, blockNumber: t.blockNumber, logs: t.logs };
      },
      async getBlock({ blockNumber }: { blockNumber: bigint }) {
        return { number: blockNumber, timestamp: tsOf(blockNumber) };
      },
      async getBlockNumber() {
        return self.head;
      },
      async request({ method, params }: { method: string; params: [{ fromBlock: Hex; toBlock: Hex | "latest"; topics: (Hex | Hex[] | null)[]; address?: Address | Address[] }] }) {
        if (method !== "eth_getLogs") throw new Error(`unexpected ${method}`);
        const { fromBlock, toBlock, topics } = params[0];
        const address = params[0].address === undefined ? undefined : ([] as Address[]).concat(params[0].address);
        const fb = BigInt(fromBlock);
        const tb = toBlock === "latest" ? self.head : BigInt(toBlock);
        self.getLogsCalls.push({ fromBlock: fb, toBlock: tb });
        const match = (want: Hex | Hex[] | null | undefined, got: Hex | undefined) =>
          want == null || (Array.isArray(want) ? want.map((w) => w.toLowerCase()).includes(got?.toLowerCase() ?? "") : want.toLowerCase() === got?.toLowerCase());
        const out = [];
        for (const t of self.txs.values()) {
          if (t.blockNumber < fb || t.blockNumber > tb || t.status !== "success") continue;
          for (const l of t.logs) {
            if (address && !address.map(getAddress).includes(getAddress(l.address))) continue;
            if (topics.every((want, i) => match(want, l.topics[i]))) out.push({ ...l, transactionHash: t.hash, blockNumber: toHex(t.blockNumber) });
          }
        }
        return out;
      },
    } as unknown as ChainReader;
  }
}

export { zeroAddress };
