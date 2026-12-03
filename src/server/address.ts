import "server-only";
import { z } from "zod";
import { normalizeAnyAddress, type ChainKind } from "@/lib/chains";
import { EVM_TX_HASH_RE, SOLANA_SIG_RE } from "@/lib/format";

export { chainOf, normalizeAnyAddress } from "@/lib/chains";

/** Any supported wallet address, normalized (EVM checksummed, Solana as-is). */
export const zWallet = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizeAnyAddress(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Not a valid Solana or EVM wallet address" });
      return z.NEVER;
    }
    return n;
  });

/** A transaction id on any supported chain: 0x… hash (stored lowercase) or Solana signature. */
export const zTxId = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (EVM_TX_HASH_RE.test(v)) return { chain: "base" as ChainKind, txHash: v.toLowerCase() };
    if (SOLANA_SIG_RE.test(v)) return { chain: "solana" as ChainKind, txHash: v };
    ctx.addIssue({ code: "custom", message: "Not a valid Solana signature or 0x transaction hash" });
    return z.NEVER;
  });

/** Positive USDC amount with at most 6 decimals, kept as a string for exact Decimal storage. */
export const zUsdc = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,6})?$/.test(v), "Must be a USDC amount with at most 6 decimals")
  .refine((v) => Number(v) > 0, "Must be greater than zero");
