-- Delivery run settlement cash session link, offline completion idempotency and official stop receipt
ALTER TABLE "DeliveryRun" ADD COLUMN "settledCashSessionId" TEXT;
ALTER TABLE "DeliveryStop" ADD COLUMN "completionIdempotencyKey" TEXT;
ALTER TABLE "DeliveryStop" ADD COLUMN "deliveryReceiptId" TEXT;

CREATE UNIQUE INDEX "DeliveryStop_completionIdempotencyKey_key" ON "DeliveryStop"("completionIdempotencyKey");
CREATE UNIQUE INDEX "DeliveryStop_deliveryReceiptId_key" ON "DeliveryStop"("deliveryReceiptId");
CREATE INDEX "DeliveryRun_settledCashSessionId_idx" ON "DeliveryRun"("settledCashSessionId");

ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_settledCashSessionId_fkey"
  FOREIGN KEY ("settledCashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_deliveryReceiptId_fkey"
  FOREIGN KEY ("deliveryReceiptId") REFERENCES "DeliveryReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;
