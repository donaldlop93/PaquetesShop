-- Planilla mensual por sucursal: PayrollRun.branchId con backfill a sucursal principal.

-- AlterTable
ALTER TABLE "PayrollRun" ADD COLUMN "branchId" TEXT;

-- Backfill existing runs to main branch before enforcing NOT NULL.
UPDATE "PayrollRun"
SET "branchId" = (SELECT id FROM "Branch" WHERE "isMain" = true LIMIT 1)
WHERE "branchId" IS NULL;

-- AlterTable
ALTER TABLE "PayrollRun" ALTER COLUMN "branchId" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "PayrollRun_branchId_periodCode_key" ON "PayrollRun"("branchId", "periodCode");

-- AddForeignKey
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
