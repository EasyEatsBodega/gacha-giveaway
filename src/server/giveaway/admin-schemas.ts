import "server-only";
import { z } from "zod";
import { zTxId, zUsdc } from "../address";

const date = z.coerce.date();

export const TierInput = z.strictObject({
  name: z.string().trim().min(1).max(60),
  minPriceUsdc: z.union([z.string(), z.number()]).transform((v) => String(v).trim())
    .refine((v) => /^\d+(\.\d{1,6})?$/.test(v), "Must be a USDC amount (0 or more)"),
  bonusEntries: z.coerce.number().int().min(0).max(10_000),
});

export const TiersInput = z
  .strictObject({ tiers: z.array(TierInput).max(50) })
  .refine((v) => new Set(v.tiers.map((t) => t.name.toLowerCase())).size === v.tiers.length, "Tier names must be unique");

const giveawayFields = {
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).nullish(),
  purchaseWindowStart: date,
  purchaseWindowEnd: date,
  entriesCloseAt: date,
  baseEntries: z.coerce.number().int().min(0).max(1000),
  maxBonusEntries: z.coerce.number().int().min(0).max(100_000).nullable(),
  numWinners: z.coerce.number().int().min(1).max(1000),
  unpricedBonusEntries: z.coerce.number().int().min(0).max(10_000),
};

export const CreateGiveaway = z
  .strictObject({
    ...giveawayFields,
    baseEntries: giveawayFields.baseEntries.default(1),
    maxBonusEntries: giveawayFields.maxBonusEntries.default(null),
    numWinners: giveawayFields.numWinners.default(1),
    unpricedBonusEntries: giveawayFields.unpricedBonusEntries.default(1),
    tiers: z.array(TierInput).max(50).default([]),
  })
  .refine((v) => v.purchaseWindowStart < v.purchaseWindowEnd, { message: "Purchase window must end after it starts", path: ["purchaseWindowEnd"] });

export const UpdateGiveaway = z
  .strictObject({
    ...Object.fromEntries(Object.entries(giveawayFields).map(([k, v]) => [k, v.optional()])) as {
      [K in keyof typeof giveawayFields]: z.ZodOptional<(typeof giveawayFields)[K]>;
    },
    status: z.enum(["DRAFT", "OPEN", "CLOSED"]).optional(),
  });

export const EntryAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("disqualify"), reason: z.string().trim().min(3).max(500) }),
  z.strictObject({ action: z.literal("reinstate"), reason: z.string().trim().min(3).max(500) }),
  z.strictObject({
    action: z.literal("adjust"),
    manualAdjustment: z.coerce.number().int().min(-100_000).max(100_000),
    reason: z.string().trim().min(3).max(500),
  }),
]);

export const ManualPurchase = z.strictObject({ txHash: zTxId });

// Note: no recipient field. The winner's wallet is fixed by the draw.
export const FulfillInput = z.strictObject({
  ripTxHash: zTxId,
  transferTxHash: zTxId,
  ripCostUsdc: zUsdc,
  cardId: z.string().trim().max(100).optional(),
});

export const DepositInput = z.strictObject({
  amountUsdc: zUsdc,
  txHash: zTxId,
  receivedAt: date,
  note: z.string().trim().max(500).optional(),
});
