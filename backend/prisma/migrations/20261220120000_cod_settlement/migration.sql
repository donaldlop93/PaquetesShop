-- Liquidaciones COD formales: acumuladores de COD recaudado y submayor CodSettlement.

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN "codCollectedNio" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "DeliveryStop" ADD COLUMN "codCollectedNio" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CodSettlement" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "grossCodNio" DECIMAL(14,2) NOT NULL,
    "commissionNio" DECIMAL(14,2) NOT NULL,
    "netPayableNio" DECIMAL(14,2) NOT NULL,
    "paymentAcctCode" TEXT NOT NULL,
    "cashSessionId" TEXT,
    "journalEntryId" TEXT,
    "settledById" TEXT NOT NULL,
    "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CodSettlement_shipmentId_key" ON "CodSettlement"("shipmentId");

-- CreateIndex
CREATE INDEX "CodSettlement_branchId_settledAt_idx" ON "CodSettlement"("branchId", "settledAt");

-- CreateIndex
CREATE INDEX "CodSettlement_customerId_settledAt_idx" ON "CodSettlement"("customerId", "settledAt");

-- CreateIndex
CREATE INDEX "CodSettlement_cashSessionId_idx" ON "CodSettlement"("cashSessionId");

-- AddForeignKey
ALTER TABLE "CodSettlement" ADD CONSTRAINT "CodSettlement_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodSettlement" ADD CONSTRAINT "CodSettlement_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodSettlement" ADD CONSTRAINT "CodSettlement_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodSettlement" ADD CONSTRAINT "CodSettlement_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
