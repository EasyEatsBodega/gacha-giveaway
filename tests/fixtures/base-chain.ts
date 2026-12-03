/**
 * SYNTHETIC BASE FIXTURES. Collector Crypt's Base gacha addresses and pull transactions are not
 * confirmed. TODO(collector-crypt): replace with real pull transactions captured from Base.
 */
import { encodeAbiParameters, getAddress, pad, parseUnits, toHex, zeroAddress, type Address, type Hex } from "viem";
import type { ChainReader } from "@/server/verification/base";
import { TOPIC_TRANSFER, TOPIC_TRANSFER_SINGLE } from "@/server/verification/base";
import { BASE_GACHA, NFT, USDC } from "../test-env";

export const BUYER = getAddress("0x00000000000000000000000000000000000000b1");
export const OTHER = getAddress("0x00000000000000000000000000000000000000b2");
export const TREASURY = getAddress("0x00000000000000000000000000000000000000c1");
export { BASE_GACHA };

const GENESIS = Date.parse("2026-12-01T00:00:00Z") / 1000;
/** Base makes a block every 2 seconds. */
export const blockAt = (iso: string) => BigInt((Date.parse(iso) / 1000 - GENESIS) / 2);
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

  /** A pull: the gacha sends card `tokenId` to `to`; optionally `to` paid `usdc` in the same tx. */
  pull(opts: { to?: Address; from?: Address; tokenId?: bigint; usdc?: string; at?: string; status?: "success" | "reverted"; erc1155?: boolean } = {}) {
    const to = opts.to ?? BUYER;
    const from = opts.from ?? getAddress(BASE_GACHA);
    const id = opts.tokenId ?? BigInt(counter + 1000);
    const logs = [opts.erc1155 ? nft1155(from, to, id) : nft721(from, to, id)];
    if (opts.usdc) logs.unshift(usdcTransfer(to, TREASURY, opts.usdc));
    return this.add({ from: opts.usdc ? to : TREASURY, status: opts.status, blockNumber: opts.at ? blockAt(opts.at) : undefined, logs });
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
      async request({ method, params }: { method: string; params: [{ fromBlock: Hex; toBlock: Hex; topics: (Hex | Hex[] | null)[]; address?: Address[] }] }) {
        if (method !== "eth_getLogs") throw new Error(`unexpected ${method}`);
        const { fromBlock, toBlock, topics, address } = params[0];
        const fb = BigInt(fromBlock);
        const tb = BigInt(toBlock);
        self.getLogsCalls.push({ fromBlock: fb, toBlock: tb });
        const match = (want: Hex | Hex[] | null | undefined, got: Hex | undefined) =>
          want == null || (Array.isArray(want) ? want.map((w) => w.toLowerCase()).includes(got?.toLowerCase() ?? "") : want.toLowerCase() === got?.toLowerCase());
        const out = [];
        for (const t of self.txs.values()) {
          if (t.blockNumber < fb || t.blockNumber > tb || t.status !== "success") continue;
          for (const l of t.logs) {
            if (address && !address.map(getAddress).includes(getAddress(l.address))) continue;
            if (topics.every((want, i) => match(want, l.topics[i]))) out.push({ ...l, transactionHash: t.hash });
          }
        }
        return out;
      },
    } as unknown as ChainReader;
  }
}

export { zeroAddress };
