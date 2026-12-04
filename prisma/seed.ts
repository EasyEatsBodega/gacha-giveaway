/**
 * Local/dev seed: an open giveaway with the pack giveaway's tiers.
 * Admin access comes from ADMIN_WALLETS in .env (put your own wallet there).
 * SEED_DEMO_ENTRIES=1 also adds a few fake entrants so the admin screens have data.
 * Not for production.
 */
import { PrismaClient } from "@prisma/client";
import { getAddress } from "viem";
import bs58 from "bs58";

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
      description: "Everyone who signs up gets one entry. Pull packs from the gacha during the window for bonus entries.",
      status: "OPEN",
      purchaseWindowStart: new Date(now - 7 * day),
      purchaseWindowEnd: new Date(now + 7 * day),
      entriesCloseAt: new Date(now + 7 * day),
      // The pack giveaway's rules: 1 entry for everyone, plus 2 / 5 / 10 per $25 / $50 / $100 rip.
      // Only those pack prices count, so pulls with no USD price get nothing extra.
      baseEntries: 1,
      maxBonusEntries: null,
      numWinners: 3,
      unpricedBonusEntries: 0,
      createdBy: admin,
      tiers: {
        create: [
          { name: "$25 pack", minPriceUsdc: "25", bonusEntries: 2 },
          { name: "$50 pack", minPriceUsdc: "50", bonusEntries: 5 },
          { name: "$100 pack", minPriceUsdc: "100", bonusEntries: 10 },
        ],
      },
    },
  });
  await db.auditLog.create({ data: { actor: admin, action: "giveaway.created", subjectType: "giveaway", subjectId: g.id, details: { seeded: true } } });
  console.log(`Created demo giveaway ${g.id}`);

  if (process.env.SEED_DEMO_ENTRIES === "1") {
    // Fake but well-formed wallets: Solana (base58, 32 bytes) and Base (checksummed).
    const sol = (n: number) => bs58.encode(Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + n * 13) % 256));
    const evm = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
    const wallets: { wallet: string; chain: "solana" | "base"; pulls: (string | null)[] }[] = [
      { wallet: sol(1), chain: "solana", pulls: ["100", null] }, // $100 pack + one paid by card (no price: +0)
      { wallet: sol(2), chain: "solana", pulls: ["50"] },
      { wallet: sol(3), chain: "solana", pulls: [] },
      { wallet: evm(0xda7a1), chain: "base", pulls: ["25"] },
      { wallet: evm(0xda7a2), chain: "base", pulls: [] },
    ];
    let n = 0;
    for (const { wallet, chain, pulls } of wallets) {
      await db.entry.create({ data: { giveawayId: g.id, walletAddress: wallet, chain } });
      for (const usdc of pulls) {
        n++;
        await db.purchase.create({
          data: {
            giveawayId: g.id,
            walletAddress: wallet,
            chain,
            txHash: chain === "solana" ? bs58.encode(Uint8Array.from({ length: 64 }, (_, i) => (i + n * 31) % 256)) : `0x${n.toString(16).padStart(64, "d")}`,
            cardId: chain === "solana" ? sol(100 + n) : `${evm(0xc0ffee)}:${n}`,
            fromAddress: chain === "solana" ? "GachazZscHZ5bn3vnq1yEC4zpYdhAYJBzuKJwSJksc9z" : null,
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
