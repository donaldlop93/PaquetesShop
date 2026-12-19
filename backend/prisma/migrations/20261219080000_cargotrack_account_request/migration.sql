-- CreateTable
CREATE TABLE "CargotrackAccountRequest" (
    "id" TEXT NOT NULL,
    "externalTransactionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "tid" TEXT,
    "codControl" TEXT,
    "boxNumber" TEXT,
    "email" TEXT,
    "errorCode" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CargotrackAccountRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CargotrackAccountRequest_externalTransactionId_key" ON "CargotrackAccountRequest"("externalTransactionId");
CREATE UNIQUE INDEX "CargotrackAccountRequest_tid_key" ON "CargotrackAccountRequest"("tid");
