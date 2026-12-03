// Pure entry math, shared by server and admin UI.

export type TierLike = { id?: string; name: string; minPriceUsdc: string | number; bonusEntries: number };
export type PurchaseLike = { txHash: string; qualifies: boolean; amountUsdc: string | null };

/** Highest tier whose minimum price is <= the amount paid. */
export function tierFor<T extends TierLike>(amountUsdc: string | null, tiers: T[]): T | null {
  if (amountUsdc === null) return null;
  const amount = Number(amountUsdc);
  let best: T | null = null;
  for (const t of tiers) {
    if (amount >= Number(t.minPriceUsdc) && (!best || Number(t.minPriceUsdc) > Number(best.minPriceUsdc))) {
      best = t;
    }
  }
  return best;
}

export type EntryBreakdown = {
  base: number;
  bonus: number;
  uncappedBonus: number;
  capped: boolean;
  adjustment: number;
  total: number;
  purchases: { txHash: string; qualifies: boolean; amountUsdc: string | null; tier: string | null; bonus: number }[];
};

export function computeEntries(input: {
  giveaway: { baseEntries: number; maxBonusEntries: number | null };
  tiers: TierLike[];
  purchases: PurchaseLike[];
  manualAdjustment?: number;
  disqualified?: boolean;
}): EntryBreakdown {
  const purchases = input.purchases.map((p) => {
    const tier = p.qualifies ? tierFor(p.amountUsdc, input.tiers) : null;
    return {
      txHash: p.txHash,
      qualifies: p.qualifies,
      amountUsdc: p.amountUsdc,
      tier: tier?.name ?? null,
      bonus: tier?.bonusEntries ?? 0,
    };
  });
  const uncappedBonus = purchases.reduce((s, p) => s + p.bonus, 0);
  const cap = input.giveaway.maxBonusEntries;
  const bonus = cap === null ? uncappedBonus : Math.min(uncappedBonus, cap);
  const adjustment = input.manualAdjustment ?? 0;
  const total = input.disqualified ? 0 : Math.max(0, input.giveaway.baseEntries + bonus + adjustment);
  return {
    base: input.giveaway.baseEntries,
    bonus,
    uncappedBonus,
    capped: bonus < uncappedBonus,
    adjustment,
    total,
    purchases,
  };
}
