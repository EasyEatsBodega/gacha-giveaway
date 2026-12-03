import { describe, expect, it } from "vitest";
import { computeEntries, tierFor } from "@/lib/entries";
import { canonicalSnapshot, snapshotHash, weightedDraw } from "@/lib/draw";

const tiers = [
  { name: "Bronze", minPriceUsdc: "25", bonusEntries: 2 },
  { name: "Silver", minPriceUsdc: "50", bonusEntries: 5 },
  { name: "Gold", minPriceUsdc: "100", bonusEntries: 12 },
];
const g = { baseEntries: 1, maxBonusEntries: null, unpricedBonusEntries: 1 };

describe("tiers and entry counts", () => {
  it("picks the highest tier the amount reaches", () => {
    expect(tierFor("24.99", tiers)).toBeNull();
    expect(tierFor("25", tiers)?.name).toBe("Bronze");
    expect(tierFor("99.999999", tiers)?.name).toBe("Silver");
    expect(tierFor("250", tiers)?.name).toBe("Gold");
    expect(tierFor(null, tiers)).toBeNull();
  });

  it("gives a non-buyer exactly the base entry", () => {
    expect(computeEntries({ giveaway: g, tiers, pulls: [] }).total).toBe(1);
  });

  it("adds tier bonuses for each qualifying purchase only", () => {
    const r = computeEntries({
      giveaway: g,
      tiers,
      pulls: [
        { key: "0x1:a", qualifies: true, amountUsdc: "50" },
        { key: "0x2:b", qualifies: true, amountUsdc: "100" },
        { key: "0x3:c", qualifies: false, amountUsdc: "100" },
      ],
    });
    expect(r.bonus).toBe(17);
    expect(r.total).toBe(18);
    expect(r.pulls.map((p) => p.tier)).toEqual(["Silver", "Gold", null]);
  });

  it("gives an unpriced pull (card paid, or no tier matched) the giveaway's unpriced bonus", () => {
    const r = computeEntries({
      giveaway: { ...g, unpricedBonusEntries: 3 },
      tiers,
      pulls: [
        { key: "s1:m1", qualifies: true, amountUsdc: null },
        { key: "s2:m2", qualifies: true, amountUsdc: "10" },
        { key: "s3:m3", qualifies: false, amountUsdc: null },
      ],
    });
    expect(r.pulls.map((p) => [p.tier, p.bonus])).toEqual([["Unpriced pull", 3], ["Unpriced pull", 3], [null, 0]]);
    expect(r.total).toBe(7);
  });

  it("applies the bonus cap, manual adjustment and disqualification", () => {
    const purchases = [{ key: "0x1:a", qualifies: true, amountUsdc: "100" }, { key: "0x2:b", qualifies: true, amountUsdc: "100" }];
    const capped = computeEntries({ giveaway: { ...g, maxBonusEntries: 15 }, tiers, pulls: purchases });
    expect(capped).toMatchObject({ bonus: 15, uncappedBonus: 24, capped: true, total: 16 });
    expect(computeEntries({ giveaway: g, tiers, pulls: purchases, manualAdjustment: -5 }).total).toBe(20);
    expect(computeEntries({ giveaway: g, tiers, pulls: [], manualAdjustment: -5 }).total).toBe(0);
    expect(computeEntries({ giveaway: g, tiers, pulls: purchases, disqualified: true }).total).toBe(0);
  });
});

describe("weighted draw", () => {
  const seed = `0x${"11".repeat(32)}` as const;
  const rows = [
    { entryId: "a", walletAddress: "0xA", weight: 1 },
    { entryId: "b", walletAddress: "0xB", weight: 18 },
    { entryId: "c", walletAddress: "0xC", weight: 0 },
    { entryId: "d", walletAddress: "0xD", weight: 6 },
  ];

  it("is deterministic and order-independent for a given seed", () => {
    const one = weightedDraw(rows, seed, 2);
    const two = weightedDraw([...rows].reverse(), seed, 2);
    expect(one).toEqual(two);
    expect(snapshotHash(canonicalSnapshot(rows))).toBe(snapshotHash(canonicalSnapshot([...rows].reverse())));
  });

  it("never picks a zero-weight entry or the same entry twice", () => {
    const winners = weightedDraw(rows, seed, 10);
    expect(winners.map((w) => w.entryId).sort()).toEqual(["a", "b", "d"]);
  });

  it("picks in proportion to weight", () => {
    const counts: Record<string, number> = { a: 0, b: 0, d: 0 };
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const s = `0x${i.toString(16).padStart(64, "0")}` as const;
      counts[weightedDraw(rows, s, 1)[0]!.entryId]!++;
    }
    // Expected shares: 1/25, 18/25, 6/25
    expect(counts.a! / N).toBeCloseTo(0.04, 1);
    expect(counts.b! / N).toBeCloseTo(0.72, 1);
    expect(counts.d! / N).toBeCloseTo(0.24, 1);
  });
});
