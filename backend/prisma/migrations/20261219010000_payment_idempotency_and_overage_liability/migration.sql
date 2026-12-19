-- Add idempotency metadata to Payment so replay requests compare all semantic fields.
ALTER TABLE "Payment" ADD COLUMN "useCredit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Payment" ADD COLUMN "creditExceptionReason" TEXT;

-- Provisional liability account for blind-close overages until CPA confirms the code (handoff §3.5 / Q23).
INSERT INTO "Account" ("id", "code", "name", "type", "isPostable", "isActive")
VALUES ('acct_2104_03_overage_liability', '2104.03', 'Sobrantes de Caja por Identificar (pendiente revisión)', 'LIABILITY', true, true)
ON CONFLICT ("code") DO NOTHING;
