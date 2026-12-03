/**
 * Local/dev seed: an open giveaway with example tiers.
 * Admin access comes from ADMIN_WALLETS in .env (put your own wallet there).
 * SEED_DEMO_ENTRIES=1 also adds a few fake entrants so the admin screens have data.
 * Not for production.
 */
import { PrismaClient } from "@prisma/client";
import { getAddress } from "viem";

const db = new PrismaClient();

async function main() {
  const admin = (process.env.ADMIN_WALLETS ?? "").split(",")[0]?.trim() || "seed";
  const existing = await db.giveaway.findFirst({ where: { name: "Demo pack giveaway" } });
  if (existing) {
    console.log(`Demo giveaway already exists (${existing.id}); nothing to do.`);
    return;
  }
  const now = Date.now();
  const day = 86_400_000;
  const g = await db.giveaway.create({
    data: {
      name: "Demo pack giveaway",
      description: "Everyone who signs up gets one entry. Buy a pack during the window for bonus entries.",
      status: "OPEN",
      purchaseWindowStart: new Date(now - 7 * day),
      purchaseWindowEnd: new Date(now + 7 * day),
      entriesCloseAt: new Date(now + 7 * day),
      baseEntries: 1,
      maxBonusEntries: 50,
      numWinners: 3,
      createdBy: admin,
      tiers: {
        create: [
          { name: "Starter", minPriceUsdc: "25", bonusEntries: 2 },
          { name: "Pro", minPriceUsdc: "50", bonusEntries: 5 },
          { name: "Elite", minPriceUsdc: "100", bonusEntries: 12 },
        ],
      },
    },
  });
  await db.auditLog.create({ data: { actor: admin, action: "giveaway.created", subjectType: "giveaway", subjectId: g.id, details: { seeded: true } } });
  console.log(`Created demo giveaway ${g.id}`);

  if (process.env.SEED_DEMO_ENTRIES === "1") {
    const wallets = [
      ["0x00000000000000000000000000000000000Da7a1", "100"],
      ["0x00000000000000000000000000000000000Da7a2", "50"],
      ["0x00000000000000000000000000000000000dA7a3", null],
      ["0x00000000000000000000000000000000000Da7A4", null],
    ] as const;
    for (const [i, [raw, usdc]] of wallets.entries()) {
      const wallet = getAddress(raw.toLowerCase());
      await db.entry.create({ data: { giveawayId: g.id, walletAddress: wallet } });
      if (usdc) {
        await db.purchase.create({
          data: {
            giveawayId: g.id,
            walletAddress: wallet,
            txHash: `0x${(i + 1).toString(16).padStart(64, "d")}`,
            qualifies: true,
            checks: [{ id: "seed", label: "Seeded demo data", passed: true, reason: "Not a real transaction" }],
            amountUsdc: usdc,
            timestamp: new Date(now - day),
            source: "seed",
          },
        });
      }
    }
    console.log(`Added ${wallets.length} demo entries`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
