/**
 * SYNTHETIC FIXTURES. Collector Crypt's Base contracts and purchase calldata are not confirmed yet.
 * TODO(collector-crypt): replace these with real purchase / transfer transactions (tx, receipt and
 * block) captured from Base once we have them, and set GACHA/selector values in tests/test-env.ts.
 */
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  pad,
  parseAbi,
  parseUnits,
  type Address,
  type Hex,
} from "viem";
import type { ChainReader } from "@/server/verification/base";
import { GACHA, NFT, USDC } from "../test-env";

export const BUYER = getAddress("0x00000000000000000000000000000000000000b1");
export const OTHER = getAddress("0x00000000000000000000000000000000000000b2");
export const TREASURY = getAddress("0x00000000000000000000000000000000000000c1");
export const PURCHASE_SELECTOR = "0xa0712d68"; // synthetic "mint(uint256)"

const GENESIS = Date.parse("2026-12-01T00:00:00Z") / 1000;
/** Base makes a block every 2 seconds. */
export const blockAt = (iso: string) => BigInt((Date.parse(iso) / 1000 - GENESIS) / 2);
const tsOf = (n: bigint) => BigInt(GENESIS) + n * 2n;

const ERC20 = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const ERC721 = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]);

export type Log = { address: Address; topics: Hex[]; data: Hex };

export function usdcTransfer(from: Address, to: Address, usdc: string): Log {
  return {
    address: USDC,
    topics: encodeEventTopics({ abi: ERC20, eventName: "Transfer", args: { from, to } }) as Hex[],
    data: encodeAbiParameters([{ type: "uint256" }], [parseUnits(usdc, 6)]),
  };
}

export function nftTransfer(from: Address, to: Address, tokenId: bigint, contract: Address = NFT): Log {
  return {
    address: contract,
    topics: encodeEventTopics({ abi: ERC721, eventName: "Transfer", args: { from, to, tokenId } }) as Hex[],
    data: "0x",
  };
}

type FakeTx = {
  hash: Hex;
  from: Address;
  to: Address | null;
  input: Hex;
  status: "success" | "reverted";
  blockNumber: bigint;
  logs: Log[];
};

let counter = 0;
export function txHash(): Hex {
  counter += 1;
  return pad(`0x${counter.toString(16)}`, { size: 32 });
}

/** In-memory stand-in for viem's PublicClient. */
export class FakeChain {
  txs = new Map<string, FakeTx>();
  head = blockAt("2026-12-31T00:00:00Z");
  getLogsCalls: { fromBlock: bigint; toBlock: bigint }[] = [];

  add(tx: Partial<FakeTx> & { from: Address }): FakeTx {
    const full: FakeTx = {
      hash: tx.hash ?? txHash(),
      to: tx.to === undefined ? getAddress(GACHA) : tx.to,
      input: tx.input ?? (`${PURCHASE_SELECTOR}${"0".repeat(64)}` as Hex),
      status: tx.status ?? "success",
      blockNumber: tx.blockNumber ?? blockAt("2026-12-10T12:00:00Z"),
      logs: tx.logs ?? [],
      from: tx.from,
    };
    this.txs.set(full.hash.toLowerCase(), full);
    return full;
  }

  /** A typical pack purchase: buyer calls the gacha contract and pays `usdc` USDC to the treasury. */
  purchase(opts: { from?: Address; usdc?: string; at?: string; to?: Address | null; input?: Hex; status?: "success" | "reverted"; payTo?: Address } = {}) {
    const from = opts.from ?? BUYER;
    return this.add({
      from,
      to: opts.to,
      input: opts.input,
      status: opts.status,
      blockNumber: opts.at ? blockAt(opts.at) : undefined,
      logs: [usdcTransfer(from, opts.payTo ?? TREASURY, opts.usdc ?? "50")],
    });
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
        return { hash: t.hash, from: t.from, to: t.to, input: t.input, blockNumber: t.blockNumber };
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
      async getLogs({ args, fromBlock, toBlock }: { args: { from: Address }; fromBlock: bigint; toBlock: bigint }) {
        self.getLogsCalls.push({ fromBlock, toBlock });
        const out = [];
        for (const t of self.txs.values()) {
          if (t.blockNumber < fromBlock || t.blockNumber > toBlock || t.status !== "success") continue;
          for (const l of t.logs) {
            if (getAddress(l.address) !== getAddress(USDC)) continue;
            const from = getAddress(`0x${l.topics[1]!.slice(26)}`);
            const to = getAddress(`0x${l.topics[2]!.slice(26)}`);
            if (from === getAddress(args.from)) out.push({ ...l, transactionHash: t.hash, args: { from, to } });
          }
        }
        return out;
      },
    } as unknown as ChainReader;
  }
}
