-- Gastos, resolucion de sobrantes y liquidacion de CxC de empleados.

ALTER TABLE "CashOverage" ADD COLUMN "resolutionJournalEntryId" TEXT;

ALTER TABLE "EmployeeReceivable" ADD COLUMN "settlementCashSessionId" TEXT;

CREATE INDEX "EmployeeReceivable_settlementCashSessionId_idx" ON "EmployeeReceivable"("settlementCashSessionId");

ALTER TABLE "EmployeeReceivable"
  ADD CONSTRAINT "EmployeeReceivable_settlementCashSessionId_fkey"
  FOREIGN KEY ("settlementCashSessionId") REFERENCES "CashRegisterSession"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
