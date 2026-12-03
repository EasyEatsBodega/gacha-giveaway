// Deterministic weighted draw. Given the same snapshot and seed, anyone can recompute the winners.
import { encodePacked, keccak256, type Hex } from "viem";

export const DRAW_ALGORITHM = "keccak-weighted-without-replacement-v1";

export type SnapshotRow = { entryId: string; walletAddress: string; weight: number };

/** Canonical order: by wallet address (case-insensitive), zero weights removed. */
export function canonicalSnapshot(rows: SnapshotRow[]): SnapshotRow[] {
  return rows
    .filter((r) => r.weight > 0)
    .map((r) => ({ entryId: r.entryId, walletAddress: r.walletAddress, weight: r.weight }))
    .sort((a, b) => a.walletAddress.toLowerCase().localeCompare(b.walletAddress.toLowerCase()));
}

export function snapshotHash(rows: SnapshotRow[]): Hex {
  const text = rows.map((r) => `${r.walletAddress.toLowerCase()}:${r.weight}`).join("\n");
  return keccak256(new TextEncoder().encode(text));
}

/**
 * Pick `count` distinct winners. For pick k, r = keccak256(seed ‖ k) mod remainingWeight, then walk
 * the remaining rows (canonical order) until the cumulative weight exceeds r. The 256-bit hash makes
 * modulo bias negligible.
 */
export function weightedDraw(rows: SnapshotRow[], seed: Hex, count: number): SnapshotRow[] {
  const remaining = canonicalSnapshot(rows);
  const winners: SnapshotRow[] = [];
  for (let k = 0; k < count && remaining.length > 0; k++) {
    const total = remaining.reduce((s, r) => s + BigInt(r.weight), 0n);
    const r = BigInt(keccak256(encodePacked(["bytes32", "uint256"], [seed, BigInt(k)]))) % total;
    let acc = 0n;
    let idx = 0;
    for (; idx < remaining.length; idx++) {
      acc += BigInt(remaining[idx]!.weight);
      if (r < acc) break;
    }
    winners.push(remaining[idx]!);
    remaining.splice(idx, 1);
  }
  return winners;
}
