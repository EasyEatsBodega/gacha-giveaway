import "server-only";
import { check, type Check, type Pull, type PullScanner, type PullVerifier, type PullWindow, type TransferCheckResult, type TransferVerifier, type TxVerification } from "./types";

// --- Minimal Solana JSON-RPC ----------------------------------------------------------------

export type SignatureInfo = { signature: string; slot: number; blockTime: number | null; err: unknown };

type TokenBalance = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string; decimals: number } };

export type ParsedTx = {
  slot: number;
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBalance[] | null; postTokenBalances?: TokenBalance[] | null } | null;
  transaction: { signatures: string[]; message: { accountKeys: { pubkey: string; signer: boolean; writable: boolean }[] } };
};

/** The two RPC methods we use, so tests can pass fixtures. */
export interface SolanaReader {
  getSignaturesForAddress(address: string, opts: { before?: string; until?: string; limit: number }): Promise<SignatureInfo[]>;
  getTransaction(signature: string): Promise<ParsedTx | null>;
}

export class SolanaRpc implements SolanaReader {
  private id = 0;
  constructor(private url: string, private timeoutMs = 15_000) {}

  private async call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`Solana RPC ${method} HTTP ${res.status}`);
    const body = (await res.json()) as { result?: T; error?: { message: string } };
    if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message}`);
    return body.result as T;
  }

  getSignaturesForAddress(address: string, opts: { before?: string; until?: string; limit: number }) {
    return this.call<SignatureInfo[]>("getSignaturesForAddress", [address, { ...opts, commitment: "confirmed" }]);
  }

  getTransaction(signature: string) {
    return this.call<ParsedTx | null>("getTransaction", [
      signature,
      { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "confirmed" },
    ]);
  }
}

// --- Balance deltas ---------------------------------------------------------------------------

type Delta = { owner: string; mint: string; decimals: number; delta: bigint };

/** Net token balance change per (owner, mint) in a transaction. */
export function tokenDeltas(tx: ParsedTx): Delta[] {
  const m = new Map<string, Delta>();
  const add = (b: TokenBalance, sign: 1n | -1n) => {
    if (!b.owner) return;
    const key = `${b.owner}|${b.mint}`;
    const d = m.get(key) ?? { owner: b.owner, mint: b.mint, decimals: b.uiTokenAmount.decimals, delta: 0n };
    d.delta += sign * BigInt(b.uiTokenAmount.amount);
    m.set(key, d);
  };
  for (const b of tx.meta?.preTokenBalances ?? []) add(b, -1n);
  for (const b of tx.meta?.postTokenBalances ?? []) add(b, 1n);
  return [...m.values()].filter((d) => d.delta !== 0n);
}

/** Cards (0-decimal tokens, +1) that arrived for an owner, with who they came from. */
export function cardsReceived(tx: ParsedTx, owner: string) {
  const deltas = tokenDeltas(tx);
  return deltas
    .filter((d) => d.owner === owner && d.decimals === 0 && d.delta === 1n)
    .map((d) => ({ mint: d.mint, from: deltas.find((x) => x.mint === d.mint && x.owner !== owner && x.delta < 0n)?.owner ?? null }));
}

function formatUsdc(units: bigint) {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const s = `${v / 1_000_000n}.${(v % 1_000_000n).toString().padStart(6, "0")}`.replace(/\.?0+$/, "");
  return neg ? `-${s}` : s;
}

export type SolanaConfig = {
  rpc: SolanaReader;
  /** Addresses Collector Crypt's gacha sends pulled cards from. */
  gachaAddresses: string[];
  usdcMint: string;
  maxSignaturesPerScan?: number;
};

export class SolanaPullVerifier implements PullVerifier {
  constructor(private cfg: SolanaConfig) {}

  async verifyTx({ txHash, wallet, window }: { txHash: string; wallet: string; window: PullWindow }): Promise<TxVerification> {
    const base = { chain: "solana" as const, txHash, wallet };
    let tx: ParsedTx | null = null;
    try {
      tx = await this.cfg.rpc.getTransaction(txHash);
    } catch {
      tx = null;
    }
    if (!tx) return { ...base, pulls: [], checks: [check("tx_success", false, "Transaction not found on Solana (or not yet confirmed)")] };

    const success = tx.meta && tx.meta.err === null
      ? check("tx_success", true, `Succeeded in slot ${tx.slot}`)
      : check("tx_success", false, "Transaction failed");
    const timestamp = tx.blockTime ? new Date(tx.blockTime * 1000) : null;
    const inWindow = !!timestamp && timestamp >= window.start && timestamp <= window.end;
    const windowCheck = timestamp
      ? check("in_window", inWindow, inWindow ? `At ${timestamp.toISOString()}` : `At ${timestamp.toISOString()}, outside ${window.start.toISOString()} – ${window.end.toISOString()}`)
      : check("in_window", false, "Transaction has no block time");

    const cards = cardsReceived(tx, wallet);
    if (!cards.length) {
      return { ...base, pulls: [], checks: [success, check("received", false, "No card arrived in this wallet in this transaction"), windowCheck] };
    }

    // TODO(collector-crypt): confirm with real pulls that the card moves from a gacha vault
    // address. If cards are minted straight to the buyer instead, there is no sender and we
    // accept the pull when a gacha address signed the transaction.
    const signers = tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey);
    const gachaSigner = signers.find((s) => this.cfg.gachaAddresses.includes(s));

    const usdcPaid = tokenDeltas(tx).find((d) => d.owner === wallet && d.mint === this.cfg.usdcMint && d.delta < 0n);
    const amountUsdc = usdcPaid ? formatUsdc(-usdcPaid.delta / BigInt(cards.length)) : null;

    const pulls: Pull[] = cards.map((c) => {
      const fromGacha = c.from && this.cfg.gachaAddresses.includes(c.from)
        ? check("from_gacha", true, `Sent by gacha address ${c.from}`)
        : !c.from && gachaSigner
          ? check("from_gacha", true, `Minted in a transaction signed by gacha address ${gachaSigner}`)
          : check("from_gacha", false, c.from ? `Came from ${c.from}, which is not a Collector Crypt gacha address` : "Minted outside the gacha");
      const checks: Check[] = [success, check("received", true, `Card ${c.mint}`), fromGacha, windowCheck];
      return {
        chain: "solana",
        txHash,
        cardId: c.mint,
        fromAddress: c.from,
        checks,
        qualifies: checks.every((x) => x.passed),
        amountUsdc,
        timestamp,
        blockNumber: BigInt(tx!.slot),
      };
    });
    return { ...base, pulls, checks: [success, windowCheck] };
  }
}

export class WalletTooActiveError extends Error {
  override name = "WalletTooActiveError";
}

/**
 * Pages back through the wallet's transaction history (newest first) to the start of the window.
 * Assumes the wallet's address is one of the transaction's accounts when a card arrives, which
 * holds for pNFT transfers (Token Metadata TransferV1 lists the destination owner) and for
 * transfers that create the wallet's token account. Missed pulls can be pasted by signature.
 * Cursor = newest signature already scanned.
 */
export class SolanaPullScanner implements PullScanner {
  constructor(private cfg: SolanaConfig) {}

  async scan({ wallet, window, cursor }: { wallet: string; window: PullWindow; cursor: string | null }) {
    const max = this.cfg.maxSignaturesPerScan ?? 5_000;
    const startSec = Math.floor(window.start.getTime() / 1000);
    const endSec = Math.floor(window.end.getTime() / 1000);
    const txHashes: string[] = [];
    let before: string | undefined;
    let newest: string | null = null;
    let seen = 0;

    for (;;) {
      const page = await this.cfg.rpc.getSignaturesForAddress(wallet, { before, until: cursor ?? undefined, limit: 1000 });
      if (!page.length) break;
      newest ??= page[0]!.signature;
      let reachedStart = false;
      for (const s of page) {
        seen++;
        if (s.blockTime !== null && s.blockTime < startSec) {
          reachedStart = true;
          break;
        }
        if (s.err) continue;
        if (s.blockTime !== null && s.blockTime > endSec) continue;
        txHashes.push(s.signature);
      }
      if (reachedStart || page.length < 1000) break;
      if (seen >= max) {
        throw new WalletTooActiveError(`This wallet has more than ${max} transactions since the giveaway window opened. Paste the pull transaction instead.`);
      }
      before = page[page.length - 1]!.signature;
    }
    return { txHashes, cursor: newest ?? cursor };
  }
}

export class SolanaTransferVerifier implements TransferVerifier {
  constructor(private cfg: SolanaConfig) {}

  async verifyTransfer(input: { txHash: string; expectedRecipient: string; cardId?: string | null }): Promise<TransferCheckResult> {
    let tx: ParsedTx | null = null;
    try {
      tx = await this.cfg.rpc.getTransaction(input.txHash);
    } catch {
      tx = null;
    }
    if (!tx) return { ok: false, reason: "Transfer transaction not found on Solana", transfers: [], cardId: null };
    if (!tx.meta || tx.meta.err !== null) return { ok: false, reason: "Transfer transaction failed", transfers: [], cardId: null };

    const deltas = tokenDeltas(tx).filter((d) => d.decimals === 0);
    const transfers = deltas
      .filter((d) => d.delta === 1n)
      .map((d) => ({ cardId: d.mint, to: d.owner, from: deltas.find((x) => x.mint === d.mint && x.delta < 0n)?.owner ?? null }));
    const wanted = input.cardId ? transfers.filter((t) => t.cardId === input.cardId) : transfers;
    if (!wanted.length) {
      return { ok: false, reason: input.cardId ? `No transfer of ${input.cardId} in this transaction` : "No card transfer found in this transaction", transfers, cardId: null };
    }
    const wrong = wanted.filter((t) => t.to !== input.expectedRecipient);
    if (wrong.length) {
      return { ok: false, reason: `Card went to ${wrong.map((t) => t.to).join(", ")}, not the winner's wallet ${input.expectedRecipient}`, transfers, cardId: null };
    }
    const ids = [...new Set(wanted.map((t) => t.cardId))];
    return { ok: true, reason: `${ids.join(", ")} delivered to ${input.expectedRecipient}`, transfers, cardId: ids.length === 1 ? ids[0]! : (input.cardId ?? null) };
  }
}
