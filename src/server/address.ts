import "server-only";
import { getAddress, isAddress, type Address } from "viem";
import { z } from "zod";
import { TX_HASH_RE } from "@/lib/format";

/** Returns the EIP-55 checksummed address, or null if the input isn't an address. */
export function normalizeAddress(input: unknown): Address | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!isAddress(trimmed, { strict: false })) return null;
  return getAddress(trimmed);
}

export function sameAddress(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const na = normalizeAddress(a);
  const nb = normalizeAddress(b);
  return na !== null && na === nb;
}

export const zAddress = z
  .string()
  .trim()
  .refine((v) => isAddress(v, { strict: false }), "Invalid address")
  .transform((v) => getAddress(v));

export const zTxHash = z
  .string()
  .trim()
  .regex(TX_HASH_RE, "Must be a 0x-prefixed 32-byte transaction hash")
  .transform((v) => v.toLowerCase() as `0x${string}`);

/** Positive USDC amount with at most 6 decimals, kept as a string for exact Decimal storage. */
export const zUsdc = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,6})?$/.test(v), "Must be a USDC amount with at most 6 decimals")
  .refine((v) => Number(v) > 0, "Must be greater than zero");
