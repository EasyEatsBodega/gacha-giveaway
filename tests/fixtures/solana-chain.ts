/**
 * SYNTHETIC SOLANA FIXTURES, shaped like `getTransaction(..., { encoding: "jsonParsed" })`.
 * TODO(collector-crypt): replace with real gacha pull transactions (card paid by crypto and by
 * credit card) once we have signatures, and confirm the sender is the gacha vault address.
 */
import bs58 from "bs58";
import type { ParsedTx, SignatureInfo, SolanaReader } from "@/server/verification/solana";
import { SOL_GACHA, SOL_USDC } from "../test-env";

let n = 0;
const bytes = (len: number, seed: number) => Uint8Array.from({ length: len }, (_, i) => (i * 31 + seed * 17 + 1) % 256);
export const solAddress = (seed: number) => bs58.encode(bytes(32, seed));
export const solSig = () => bs58.encode(bytes(64, ++n + 500));

export const SOL_BUYER = solAddress(1);
export const SOL_OTHER = solAddress(2);
export const SOL_MARKET = solAddress(3); // e.g. a marketplace or a friend, not the gacha
export const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

type Balance = { owner: string; mint: string; decimals: number; pre: bigint; post: bigint };

export class FakeSolana {
  txs = new Map<string, ParsedTx>();
  /** address -> signatures that touch it */
  index = new Map<string, SignatureInfo[]>();
  sigCalls = 0;

  add(opts: { signers: string[]; accounts: string[]; balances: Balance[]; at: string; err?: unknown; signature?: string }) {
    const signature = opts.signature ?? solSig();
    const slot = sec(opts.at) - sec("2026-01-01T00:00:00Z");
    const toTB = (pick: "pre" | "post") =>
      opts.balances.map((b, i) => ({ accountIndex: i + 10, mint: b.mint, owner: b.owner, uiTokenAmount: { amount: String(b[pick]), decimals: b.decimals } }));
    const keys = [...new Set([...opts.signers, ...opts.accounts])].map((pubkey) => ({ pubkey, signer: opts.signers.includes(pubkey), writable: true }));
    const tx: ParsedTx = {
      slot,
      blockTime: sec(opts.at),
      meta: { err: opts.err ?? null, preTokenBalances: toTB("pre"), postTokenBalances: toTB("post") },
      transaction: { signatures: [signature], message: { accountKeys: keys } },
    };
    this.txs.set(signature, tx);
    for (const k of keys) {
      const list = this.index.get(k.pubkey) ?? [];
      list.push({ signature, slot, blockTime: tx.blockTime, err: tx.meta!.err });
      list.sort((a, b) => b.slot - a.slot); // newest first, like the RPC
      this.index.set(k.pubkey, list);
    }
    return { signature, tx };
  }

  /** The gacha sends card `mint` to `to`. If `usdc` is set, `to` also paid that much USDC in the same tx. */
  pull(opts: { to?: string; from?: string; mint?: string; usdc?: string; at?: string; err?: unknown; minted?: boolean } = {}) {
    const to = opts.to ?? SOL_BUYER;
    const from = opts.from ?? SOL_GACHA;
    const mint = opts.mint ?? solAddress(1000 + ++n);
    const balances: Balance[] = [{ owner: to, mint, decimals: 0, pre: 0n, post: 1n }];
    if (!opts.minted) balances.push({ owner: from, mint, decimals: 0, pre: 1n, post: 0n });
    if (opts.usdc) {
      const units = BigInt(Math.round(Number(opts.usdc) * 1e6));
      balances.push({ owner: to, mint: SOL_USDC, decimals: 6, pre: 1_000_000_000n, post: 1_000_000_000n - units });
      balances.push({ owner: from, mint: SOL_USDC, decimals: 6, pre: 0n, post: units });
    }
    return {
      ...this.add({ signers: opts.usdc ? [to, from] : [from], accounts: [to, from], balances, at: opts.at ?? "2026-12-10T12:00:00Z", err: opts.err }),
      mint,
    };
  }

  /** Unrelated wallet activity (e.g. a SOL transfer) so scans have noise to skip. */
  noise(wallet: string, at: string) {
    return this.add({ signers: [wallet], accounts: [wallet, SOL_OTHER], balances: [], at });
  }

  reader(): SolanaReader {
    const self = this;
    return {
      async getSignaturesForAddress(address, { before, until, limit }) {
        self.sigCalls++;
        const all = self.index.get(address) ?? [];
        let start = before ? all.findIndex((s) => s.signature === before) + 1 : 0;
        if (before && start === 0) start = all.length;
        const out: SignatureInfo[] = [];
        for (let i = start; i < all.length && out.length < limit; i++) {
          if (all[i]!.signature === until) break;
          out.push(all[i]!);
        }
        return out;
      },
      async getTransaction(signature) {
        return self.txs.get(signature) ?? null;
      },
    };
  }
}
