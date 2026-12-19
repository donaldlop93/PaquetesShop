-- AlterTable
ALTER TABLE "DeliveryReceipt" ADD COLUMN "batchIdempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryReceipt_batchIdempotencyKey_key" ON "DeliveryReceipt"("batchIdempotencyKey");
