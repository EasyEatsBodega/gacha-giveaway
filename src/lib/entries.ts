// Pure entry math, shared by server and admin UI.

export type TierLike = { id?: string; name: string; minPriceUsdc: string | number; bonusEntries: number };
export type PullLike = { key: string; qualifies: boolean; amountUsdc: string | null };

/** Highest tier whose minimum price is <= the amount paid. */
export function tierFor<T extends TierLike>(amountUsdc: string | null, tiers: T[]): T | null {
  if (amountUsdc === null) return null;
  const amount = Number(amountUsdc);
  let best: T | null = null;
  for (const t of tiers) {
    if (amount >= Number(t.minPriceUsdc) && (!best || Number(t.minPriceUsdc) > Number(best.minPriceUsdc))) best = t;
  }
  return best;
}

export const UNPRICED_LABEL = "Unpriced pull";

export type EntryBreakdown = {
  base: number;
  bonus: number;
  uncappedBonus: number;
  capped: boolean;
  adjustment: number;
  total: number;
  pulls: { key: string; qualifies: boolean; amountUsdc: string | null; tier: string | null; bonus: number }[];
};

/**
 * total = base + min(sum of pull bonuses, cap) + adjustment, floored at 0; 0 if disqualified.
 * A qualifying pull gets its price tier's bonus. If its price isn't visible on-chain (paid by
 * card, SOL, CARDS…) or matches no tier, it gets the giveaway's unpriced bonus.
 */
export function computeEntries(input: {
  giveaway: { baseEntries: number; maxBonusEntries: number | null; unpricedBonusEntries: number };
  tiers: TierLike[];
  pulls: PullLike[];
  manualAdjustment?: number;
  disqualified?: boolean;
}): EntryBreakdown {
  const pulls = input.pulls.map((p) => {
    if (!p.qualifies) return { ...p, tier: null, bonus: 0 };
    const tier = tierFor(p.amountUsdc, input.tiers);
    return tier
      ? { ...p, tier: tier.name, bonus: tier.bonusEntries }
      : { ...p, tier: UNPRICED_LABEL, bonus: input.giveaway.unpricedBonusEntries };
  });
  const uncappedBonus = pulls.reduce((s, p) => s + p.bonus, 0);
  const cap = input.giveaway.maxBonusEntries;
  const bonus = cap === null ? uncappedBonus : Math.min(uncappedBonus, cap);
  const adjustment = input.manualAdjustment ?? 0;
  const total = input.disqualified ? 0 : Math.max(0, input.giveaway.baseEntries + bonus + adjustment);
  return { base: input.giveaway.baseEntries, bonus, uncappedBonus, capped: bonus < uncappedBonus, adjustment, total, pulls };
}
