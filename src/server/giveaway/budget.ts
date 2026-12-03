import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "../db";

export async function budgetSummary() {
  const [deposits, spent, unfulfilled] = await Promise.all([
    db.deposit.aggregate({ _sum: { amountUsdc: true } }),
    db.winner.aggregate({ _sum: { ripCostUsdc: true }, where: { fulfilledAt: { not: null } } }),
    db.winner.count({ where: { fulfilledAt: null } }),
  ]);
  const deposited = deposits._sum.amountUsdc ?? new Prisma.Decimal(0);
  const spentSum = spent._sum.ripCostUsdc ?? new Prisma.Decimal(0);
  return {
    deposited: deposited.toFixed(2),
    spent: spentSum.toFixed(2),
    remaining: deposited.minus(spentSum).toFixed(2),
    unfulfilledWinners: unfulfilled,
  };
}
