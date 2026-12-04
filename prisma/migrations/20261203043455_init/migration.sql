-- CreateEnum
CREATE TYPE "GiveawayStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED', 'DRAWN');

-- CreateEnum
CREATE TYPE "EntryStatus" AS ENUM ('ACTIVE', 'DISQUALIFIED');

-- CreateTable
CREATE TABLE "Giveaway" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "GiveawayStatus" NOT NULL DEFAULT 'DRAFT',
    "purchaseWindowStart" TIMESTAMP(3) NOT NULL,
    "purchaseWindowEnd" TIMESTAMP(3) NOT NULL,
    "entriesCloseAt" TIMESTAMP(3) NOT NULL,
    "baseEntries" INTEGER NOT NULL DEFAULT 1,
    "maxBonusEntries" INTEGER,
    "numWinners" INTEGER NOT NULL DEFAULT 1,
    "startBlock" BIGINT,
    "endBlock" BIGINT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Giveaway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PackTier" (
    "id" TEXT NOT NULL,
    "giveawayId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minPriceUsdc" DECIMAL(20,6) NOT NULL,
    "bonusEntries" INTEGER NOT NULL,

    CONSTRAINT "PackTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Entry" (
    "id" TEXT NOT NULL,
    "giveawayId" TEXT NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "status" "EntryStatus" NOT NULL DEFAULT 'ACTIVE',
    "disqualifiedReason" TEXT,
    "manualAdjustment" INTEGER NOT NULL DEFAULT 0,
    "adjustmentReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WalletScan" (
    "id" TEXT NOT NULL,
    "giveawayId" TEXT NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "scannedToBlock" BIGINT NOT NULL,
    "scannedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" TEXT NOT NULL,
    "giveawayId" TEXT NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "qualifies" BOOLEAN NOT NULL,
    "checks" JSONB NOT NULL,
    "amountUsdc" DECIMAL(20,6),
    "timestamp" TIMESTAMP(3),
    "blockNumber" BIGINT,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Draw" (
    "id" TEXT NOT NULL,
    "giveawayId" TEXT NOT NULL,
    "algorithm" TEXT NOT NULL,
    "seed" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "totalEntries" INTEGER NOT NULL,
    "entrantCount" INTEGER NOT NULL,
    "drawnBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Draw_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Winner" (
    "id" TEXT NOT NULL,
    "drawId" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "walletAddress" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "ripTxHash" TEXT,
    "transferTxHash" TEXT,
    "cardId" TEXT,
    "ripCostUsdc" DECIMAL(20,6),
    "fulfilledBy" TEXT,
    "fulfilledAt" TIMESTAMP(3),

    CONSTRAINT "Winner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deposit" (
    "id" TEXT NOT NULL,
    "amountUsdc" DECIMAL(20,6) NOT NULL,
    "txHash" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "recordedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Deposit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "subjectType" TEXT,
    "subjectId" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Nonce" (
    "id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "Nonce_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimit" (
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "PackTier_giveawayId_name_key" ON "PackTier"("giveawayId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Entry_giveawayId_walletAddress_key" ON "Entry"("giveawayId", "walletAddress");

-- CreateIndex
CREATE UNIQUE INDEX "WalletScan_giveawayId_walletAddress_key" ON "WalletScan"("giveawayId", "walletAddress");

-- CreateIndex
CREATE INDEX "Purchase_giveawayId_walletAddress_idx" ON "Purchase"("giveawayId", "walletAddress");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_giveawayId_txHash_key" ON "Purchase"("giveawayId", "txHash");

-- CreateIndex
CREATE UNIQUE INDEX "Draw_giveawayId_key" ON "Draw"("giveawayId");

-- CreateIndex
CREATE UNIQUE INDEX "Winner_transferTxHash_key" ON "Winner"("transferTxHash");

-- CreateIndex
CREATE UNIQUE INDEX "Winner_drawId_position_key" ON "Winner"("drawId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Winner_drawId_entryId_key" ON "Winner"("drawId", "entryId");

-- CreateIndex
CREATE UNIQUE INDEX "Deposit_txHash_key" ON "Deposit"("txHash");

-- CreateIndex
CREATE INDEX "AuditLog_subjectType_subjectId_idx" ON "AuditLog"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Nonce_value_key" ON "Nonce"("value");

-- CreateIndex
CREATE INDEX "Nonce_address_idx" ON "Nonce"("address");

-- AddForeignKey
ALTER TABLE "PackTier" ADD CONSTRAINT "PackTier_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletScan" ADD CONSTRAINT "WalletScan_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Draw" ADD CONSTRAINT "Draw_giveawayId_fkey" FOREIGN KEY ("giveawayId") REFERENCES "Giveaway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Winner" ADD CONSTRAINT "Winner_drawId_fkey" FOREIGN KEY ("drawId") REFERENCES "Draw"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Winner" ADD CONSTRAINT "Winner_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "Entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
