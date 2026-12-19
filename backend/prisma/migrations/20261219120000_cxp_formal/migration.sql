-- CxP formal: cuotas por cobrar, pagos y asignaciones; vinculo gasto-pasivo.

-- CreateTable
CREATE TABLE "PayableInstallment" (
    "id" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "installmentNumber" INTEGER NOT NULL,
    "dueDate" DATE NOT NULL,
    "amountOriginal" DECIMAL(14,2) NOT NULL,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,
    "paidOriginal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paidBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayableInstallment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayablePayment" (
    "id" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashSessionId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "paymentDate" DATE NOT NULL,
    "paymentAcctCode" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "amountOriginal" DECIMAL(14,2) NOT NULL,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,
    "principalBaseNio" DECIMAL(14,2) NOT NULL,
    "fxGainBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "fxLossBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reference" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayablePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayablePaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "installmentId" TEXT NOT NULL,
    "amountOriginal" DECIMAL(14,2) NOT NULL,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PayablePaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayableInstallment_payableId_installmentNumber_key" ON "PayableInstallment"("payableId", "installmentNumber");
CREATE INDEX "PayableInstallment_dueDate_idx" ON "PayableInstallment"("dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "PayablePayment_idempotencyKey_key" ON "PayablePayment"("idempotencyKey");
CREATE INDEX "PayablePayment_payableId_idx" ON "PayablePayment"("payableId");
CREATE INDEX "PayablePayment_branchId_idx" ON "PayablePayment"("branchId");
CREATE INDEX "PayablePayment_cashSessionId_idx" ON "PayablePayment"("cashSessionId");

-- CreateIndex
CREATE INDEX "PayablePaymentAllocation_paymentId_idx" ON "PayablePaymentAllocation"("paymentId");
CREATE INDEX "PayablePaymentAllocation_installmentId_idx" ON "PayablePaymentAllocation"("installmentId");

-- AddForeignKey
ALTER TABLE "PayableInstallment" ADD CONSTRAINT "PayableInstallment_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PayablePayment" ADD CONSTRAINT "PayablePayment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayablePaymentAllocation" ADD CONSTRAINT "PayablePaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PayablePayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayablePaymentAllocation" ADD CONSTRAINT "PayablePaymentAllocation_installmentId_fkey" FOREIGN KEY ("installmentId") REFERENCES "PayableInstallment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "BusinessExpense" ADD COLUMN "payableId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "BusinessExpense_payableId_key" ON "BusinessExpense"("payableId");

-- AddForeignKey
ALTER TABLE "BusinessExpense" ADD CONSTRAINT "BusinessExpense_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "Payable"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: una cuota por cada Payable existente.
INSERT INTO "PayableInstallment" (
  "id", "payableId", "installmentNumber", "dueDate",
  "amountOriginal", "amountBaseNio", "paidOriginal", "paidBaseNio"
)
SELECT
  gen_random_uuid()::text, p."id", 1, p."dueDate",
  p."totalOriginal", p."totalBaseNio",
  CASE WHEN p."currency" = 'NIO' THEN p."paidBaseNio"
       ELSE ROUND(p."paidBaseNio" / NULLIF(p."exchangeRate", 0), 2) END,
  p."paidBaseNio"
FROM "Payable" p;
