-- Multi-chain pulls: entries, pulls and scans carry a chain; one Purchase row per card received.
-- Existing rows predate Solana support, so they are backfilled as Base.

DROP INDEX "Purchase_giveawayId_txHash_key";

ALTER TABLE "Entry" ADD COLUMN "chain" TEXT NOT NULL DEFAULT 'base';
ALTER TABLE "Entry" ALTER COLUMN "chain" DROP DEFAULT;

ALTER TABLE "Giveaway" DROP COLUMN "endBlock",
DROP COLUMN "startBlock",
ADD COLUMN "unpricedBonusEntries" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Purchase" ADD COLUMN "chain" TEXT NOT NULL DEFAULT 'base',
ADD COLUMN "cardId" TEXT,
ADD COLUMN "fromAddress" TEXT;
UPDATE "Purchase" SET "cardId" = "txHash" WHERE "cardId" IS NULL;
ALTER TABLE "Purchase" ALTER COLUMN "cardId" SET NOT NULL;
ALTER TABLE "Purchase" ALTER COLUMN "chain" DROP DEFAULT;

ALTER TABLE "WalletScan" DROP COLUMN "scannedToBlock",
ADD COLUMN "chain" TEXT NOT NULL DEFAULT 'base',
ADD COLUMN "cursor" TEXT;
ALTER TABLE "WalletScan" ALTER COLUMN "chain" DROP DEFAULT;

CREATE UNIQUE INDEX "Purchase_giveawayId_chain_txHash_cardId_key" ON "Purchase"("giveawayId", "chain", "txHash", "cardId");
