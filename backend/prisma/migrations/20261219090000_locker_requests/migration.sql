-- CreateTable
CREATE TABLE "LockerRequest" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "boxNumber" TEXT,
    "customerId" TEXT,
    "processedById" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LockerRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LockerRequest_status_createdAt_idx" ON "LockerRequest"("status", "createdAt");
CREATE INDEX "LockerRequest_phone_idx" ON "LockerRequest"("phone");
