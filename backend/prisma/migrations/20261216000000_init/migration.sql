-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('NIO', 'USD');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'CONTADOR', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR');

-- CreateEnum
CREATE TYPE "ServiceModality" AS ENUM ('AIR', 'MAR', 'NATIONAL');

-- CreateEnum
CREATE TYPE "WeightUnit" AS ENUM ('LB', 'KG');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('REGISTRADO', 'EN_BODEGA_MIAMI', 'EN_TRANSITO', 'EN_PAIS_DESTINO', 'EN_BODEGA_JINOTEGA', 'EN_RUTA_ENTREGA', 'ENTREGADO', 'DEVUELTO', 'ANULADO', 'ABANDONADO');

-- CreateEnum
CREATE TYPE "ReconciliationStatus" AS ENUM ('MATCHED', 'PENDING_VALIDATION', 'RESOLVED');

-- CreateEnum
CREATE TYPE "DeliveryChannel" AS ENUM ('EN_CAJA_MOSTRADOR', 'MOTOMANDADO', 'ENCOMIENDA_DEPARTAMENTAL');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('PREPAID', 'FREIGHT_COLLECT', 'CREDIT', 'COD');

-- CreateEnum
CREATE TYPE "TenderMethod" AS ENUM ('CASH_NIO', 'CASH_USD', 'TRANSFER_NIO', 'TRANSFER_USD', 'CARD_POS', 'CHANGE_RETURN');

-- CreateEnum
CREATE TYPE "CashSessionStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "DeliveryRunStatus" AS ENUM ('IN_PROGRESS', 'SETTLED');

-- CreateEnum
CREATE TYPE "DeliveryStopOutcome" AS ENUM ('PENDING', 'DELIVERED', 'FAILED_ATTEMPT');

-- CreateEnum
CREATE TYPE "FieldCollectionMethod" AS ENUM ('CASH_NIO', 'CASH_USD', 'TRANSFER_NIO', 'PREPAID_OR_CREDIT');

-- CreateEnum
CREATE TYPE "DiscountScope" AS ENUM ('CUSTOMER', 'TARIFF');

-- CreateEnum
CREATE TYPE "ShipmentIncidentType" AS ENUM ('DAMAGE', 'LOSS', 'MISSING', 'OTHER');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "AddressChangeStatus" AS ENUM ('APPLIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ManifestStatus" AS ENUM ('CREATED', 'IN_TRANSIT', 'PARTIAL_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ErrandType" AS ENUM ('COMPRA_ENCARGO', 'MENSAJERIA_LOCAL', 'TRAMITE_BANCARIO', 'DILIGENCIA_INTERNA');

-- CreateEnum
CREATE TYPE "ErrandStatus" AS ENUM ('ASIGNADO', 'EN_PROCESO', 'COMPLETADO', 'ANULADO');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "EntryStatus" AS ENUM ('POSTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "PeriodStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "CashOverageStatus" AS ENUM ('PENDING_REVIEW', 'RECLASSIFIED', 'RECOGNIZED_AS_INCOME');

-- CreateEnum
CREATE TYPE "EmployeeReceivableStatus" AS ENUM ('OPEN', 'SETTLED');

-- CreateEnum
CREATE TYPE "EmployeeReceivableSourceType" AS ENUM ('CASH_SHORTAGE', 'ROUTE_SHORTAGE', 'ERRAND_ADVANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "CustomerLedgerStatus" AS ENUM ('OPEN', 'PARTIAL', 'PAID', 'OVERDUE', 'VOID');

-- CreateEnum
CREATE TYPE "AttendanceType" AS ENUM ('CHECK_IN', 'LUNCH_OUT', 'LUNCH_IN', 'CHECK_OUT');

-- CreateEnum
CREATE TYPE "LeaveType" AS ENUM ('VACATION', 'SICK', 'UNPAID', 'MATERNITY');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'OPTED_OUT');

-- CreateTable
CREATE TABLE "Branch" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "geofenceRadiusM" INTEGER NOT NULL DEFAULT 120,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserBranch" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserBranch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "autoLockerEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cargotrackSyncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "fiscalName" TEXT,
    "taxId" TEXT,
    "fiscalAddress" TEXT,
    "nationalIdOrRuc" TEXT,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "address" TEXT,
    "cargotrackControlCode" TEXT,
    "cargotrackBoxNumber" TEXT,
    "creditLimitNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "creditEnabled" BOOLEAN NOT NULL DEFAULT false,
    "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false,
    "whatsappOptInAt" TIMESTAMP(3),
    "whatsappOptOutAt" TIMESTAMP(3),
    "optInSource" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tariff" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "modality" "ServiceModality" NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'USD',
    "weightUnit" "WeightUnit" NOT NULL DEFAULT 'LB',
    "ratePerLb" DECIMAL(12,4) NOT NULL,
    "taxRate" DECIMAL(6,4) NOT NULL DEFAULT 0.1500,
    "minWeight" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "roundUpWeight" BOOLEAN NOT NULL DEFAULT false,
    "specialArticleFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "isTaxable" BOOLEAN NOT NULL DEFAULT false,
    "estimatedDaysText" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Tariff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountRule" (
    "id" TEXT NOT NULL,
    "scope" "DiscountScope" NOT NULL,
    "targetId" TEXT NOT NULL,
    "customerId" TEXT,
    "tariffId" TEXT,
    "percent" DECIMAL(5,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscountRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WarehouseReceipt" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "grossWeight" DECIMAL(12,4) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WarehouseReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Manifest" (
    "id" TEXT NOT NULL,
    "awbNumber" TEXT NOT NULL,
    "modality" "ServiceModality" NOT NULL,
    "status" "ManifestStatus" NOT NULL DEFAULT 'CREATED',
    "originCode" TEXT NOT NULL DEFAULT 'MIA',
    "destCode" TEXT NOT NULL DEFAULT 'JIN',
    "totalPieces" INTEGER NOT NULL DEFAULT 0,
    "totalWeight" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "shippedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Manifest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "trackingCode" TEXT NOT NULL,
    "cargotrackRef" TEXT,
    "warehouseReceiptId" TEXT,
    "carrierTracking" TEXT,
    "manifestId" TEXT,
    "reconciliationStatus" "ReconciliationStatus" NOT NULL DEFAULT 'PENDING_VALIDATION',
    "branchId" TEXT NOT NULL,
    "customerId" TEXT,
    "tariffId" TEXT,
    "modality" "ServiceModality" NOT NULL,
    "declaredWeightLb" DECIMAL(10,4) NOT NULL,
    "verifiedWeightLb" DECIMAL(10,4),
    "weightDifferenceLb" DECIMAL(10,4),
    "weightVerifiedAt" TIMESTAMP(3),
    "weightVerifiedById" TEXT,
    "lengthIn" DECIMAL(8,2),
    "widthIn" DECIMAL(8,2),
    "heightIn" DECIMAL(8,2),
    "isSpecialArticle" BOOLEAN NOT NULL DEFAULT false,
    "specialFeeAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "declaredValueUsd" DECIMAL(12,2),
    "description" TEXT NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'USD',
    "exchangeRateUsed" DECIMAL(12,4) NOT NULL,
    "tariffRateSnapshot" DECIMAL(12,4),
    "isTaxableSnapshot" BOOLEAN NOT NULL DEFAULT false,
    "discountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discountAmountNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discountAmountUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "subtotalOriginal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxOriginal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalOriginal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paidBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "codAmountNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "paymentMode" "PaymentMode" NOT NULL DEFAULT 'FREIGHT_COLLECT',
    "status" "ShipmentStatus" NOT NULL DEFAULT 'REGISTRADO',
    "arrivedWarehouseAt" TIMESTAMP(3),
    "enteredJinotegaAt" TIMESTAMP(3),
    "abandonedAt" TIMESTAMP(3),
    "deliveryAddress" TEXT,
    "deliveryZoneId" TEXT,
    "deliveryFeeNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deliveryAttemptCount" INTEGER NOT NULL DEFAULT 0,
    "deliveryChannel" "DeliveryChannel",
    "deliveredByUserId" TEXT,
    "receivedByName" TEXT,
    "receivedByDocument" TEXT,
    "deliveryNotes" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "deliveryLat" DECIMAL(10,7),
    "deliveryLng" DECIMAL(10,7),
    "proofPhotoUrl" TEXT,
    "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false,
    "whatsappOptInAt" TIMESTAMP(3),
    "whatsappOptOutAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentEvent" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "fromStatus" "ShipmentStatus",
    "toStatus" "ShipmentStatus" NOT NULL,
    "location" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShipmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShipmentIncident" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "type" "ShipmentIncidentType" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "description" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3),
    "reportedById" TEXT,
    "resolvedById" TEXT,
    "approvedAmountNio" DECIMAL(14,2),
    "resolutionNotes" TEXT,
    "journalEntryId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipmentIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryZone" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "feeNio" DECIMAL(14,2) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryZone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryReceipt" (
    "id" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "publicToken" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT,
    "channel" "DeliveryChannel",
    "snapshot" JSONB NOT NULL,
    "pdfPath" TEXT,
    "replacedBy" TEXT,
    "provisional" BOOLEAN NOT NULL DEFAULT false,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryReceiptShipment" (
    "deliveryReceiptId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,

    CONSTRAINT "DeliveryReceiptShipment_pkey" PRIMARY KEY ("deliveryReceiptId","shipmentId")
);

-- CreateTable
CREATE TABLE "DeliveryRun" (
    "id" TEXT NOT NULL,
    "runCode" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "vehiclePlate" TEXT,
    "status" "DeliveryRunStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "collectionMethod" "FieldCollectionMethod",
    "collectedTransferNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "transferReference" TEXT,
    "settledInCashSession" BOOLEAN NOT NULL DEFAULT false,
    "expectedCashNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "collectedCashNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "collectedCashUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "courierFeeNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "journalEntryId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "DeliveryRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryStop" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "deliveryRunId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "deliveryZoneId" TEXT,
    "deliveryFeeNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "outcome" "DeliveryStopOutcome" NOT NULL DEFAULT 'PENDING',
    "collectionMethod" "FieldCollectionMethod",
    "collectedNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "collectedUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "collectedTransferNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "transferReference" TEXT,
    "settledInCashSession" BOOLEAN NOT NULL DEFAULT false,
    "receivedByName" TEXT,
    "failureReason" TEXT,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "proofPhotoUrl" TEXT,
    "signatureUrl" TEXT,
    "clientRecordedAt" TIMESTAMP(3),
    "isOfflineSync" BOOLEAN NOT NULL DEFAULT false,
    "syncConflict" BOOLEAN NOT NULL DEFAULT false,
    "syncError" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DeliveryStop_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryAddressChange" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "oldAddress" TEXT,
    "newAddress" TEXT,
    "oldZoneId" TEXT,
    "newZoneId" TEXT,
    "oldFeeNio" DECIMAL(14,2),
    "newFeeNio" DECIMAL(14,2),
    "differenceNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" "AddressChangeStatus" NOT NULL DEFAULT 'APPLIED',
    "changedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryAddressChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeneralErrand" (
    "id" TEXT NOT NULL,
    "errandCode" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "type" "ErrandType" NOT NULL,
    "requesterName" TEXT NOT NULL,
    "requesterPhone" TEXT,
    "pickupAddress" TEXT NOT NULL,
    "dropoffAddress" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "purchaseAdvanceNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "serviceFeeNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "isInternalCompany" BOOLEAN NOT NULL DEFAULT false,
    "status" "ErrandStatus" NOT NULL DEFAULT 'ASIGNADO',
    "completionLat" DECIMAL(10,7),
    "completionLng" DECIMAL(10,7),
    "proofPhotoUrl" TEXT,
    "completionNotes" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "GeneralErrand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" TEXT NOT NULL,
    "rateDate" DATE NOT NULL,
    "officialRate" DECIMAL(12,4) NOT NULL,
    "buyRate" DECIMAL(12,4) NOT NULL,
    "sellRate" DECIMAL(12,4) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'BCN',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountingPeriod" (
    "id" TEXT NOT NULL,
    "periodCode" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "PeriodStatus" NOT NULL DEFAULT 'OPEN',
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,

    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "parentCode" TEXT,
    "isPostable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL,
    "entryNumber" TEXT NOT NULL,
    "entryDate" DATE NOT NULL,
    "periodCode" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "sourceModule" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "EntryStatus" NOT NULL DEFAULT 'POSTED',
    "reversedByEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JournalEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" TEXT NOT NULL,
    "journalEntryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "employeeId" TEXT,
    "currency" "Currency" NOT NULL,
    "amountOriginal" DECIMAL(14,2) NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "debitBase" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "creditBase" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "memo" TEXT,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashRegisterSession" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashierUserId" TEXT NOT NULL,
    "status" "CashSessionStatus" NOT NULL DEFAULT 'OPEN',
    "openingCashNio" DECIMAL(14,2) NOT NULL,
    "openingCashUsd" DECIMAL(14,2) NOT NULL,
    "expectedCashNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "expectedCashUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "countedCashNio" DECIMAL(14,2),
    "countedCashUsd" DECIMAL(14,2),
    "varianceNio" DECIMAL(14,2),
    "varianceUsd" DECIMAL(14,2),
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "CashRegisterSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CashOverage" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashSessionId" TEXT NOT NULL,
    "currency" "Currency" NOT NULL DEFAULT 'NIO',
    "amountNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "amountUsd" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" "CashOverageStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionReason" TEXT,
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CashOverage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashSessionId" TEXT,
    "customerId" TEXT NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "totalAppliedNio" DECIMAL(14,2) NOT NULL,
    "dueDate" DATE,
    "journalEntryId" TEXT,
    "receivedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentTender" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "method" "TenderMethod" NOT NULL,
    "currency" "Currency" NOT NULL,
    "amountOrig" DECIMAL(14,2) NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,
    "referenceCode" TEXT,

    CONSTRAINT "PaymentTender_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "allocatedBaseNio" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PaymentAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerLedgerEntry" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "shipmentId" TEXT,
    "paymentId" TEXT,
    "entryType" TEXT NOT NULL,
    "description" TEXT,
    "dueDate" DATE,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,
    "paidBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "balanceNio" DECIMAL(14,2) NOT NULL,
    "status" "CustomerLedgerStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Supplier" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rucOrEin" TEXT,
    "currency" "Currency" NOT NULL DEFAULT 'USD',
    "phone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payable" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "branchId" TEXT,
    "invoiceNumber" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "totalOriginal" DECIMAL(14,2) NOT NULL,
    "totalBaseNio" DECIMAL(14,2) NOT NULL,
    "paidBaseNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "dueDate" DATE NOT NULL,
    "journalEntryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Payable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessExpense" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cashSessionId" TEXT,
    "expenseDate" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "expenseAcctCode" TEXT NOT NULL,
    "paymentAcctCode" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchangeRate" DECIMAL(12,4) NOT NULL,
    "amountOriginal" DECIMAL(14,2) NOT NULL,
    "amountBaseNio" DECIMAL(14,2) NOT NULL,
    "receiptImageUrl" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "nationalId" TEXT NOT NULL,
    "inssNumber" TEXT,
    "hireDate" DATE NOT NULL,
    "terminationDate" DATE,
    "baseSalaryNio" DECIMAL(14,2) NOT NULL,
    "vacationDaysTaken" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "isCourier" BOOLEAN NOT NULL DEFAULT false,
    "vehiclePlate" TEXT,
    "outsideGeofenceOk" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeeProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmployeeReceivable" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "sourceType" "EmployeeReceivableSourceType" NOT NULL,
    "cashSessionId" TEXT,
    "deliveryRunId" TEXT,
    "generalErrandId" TEXT,
    "amountNio" DECIMAL(14,2) NOT NULL,
    "status" "EmployeeReceivableStatus" NOT NULL DEFAULT 'OPEN',
    "originJournalEntryId" TEXT,
    "settlementJournalEntryId" TEXT,
    "settledMethod" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "EmployeeReceivable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceRecord" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "type" "AttendanceType" NOT NULL,
    "clientRecordedAt" TIMESTAMP(3),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isOfflineSync" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "accuracyMeters" DECIMAL(10,2) NOT NULL,
    "distanceMeters" DECIMAL(12,2) NOT NULL,
    "outOfGeofenceFlag" BOOLEAN NOT NULL DEFAULT false,
    "lowAccuracyFlag" BOOLEAN NOT NULL DEFAULT false,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaveRequest" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "LeaveType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "daysCount" DECIMAL(6,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollConfig" (
    "id" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "inssEmployeeRate" DECIMAL(6,4) NOT NULL DEFAULT 0.0700,
    "inssEmployerRate" DECIMAL(6,4) NOT NULL DEFAULT 0.2150,
    "inatecRate" DECIMAL(6,4) NOT NULL DEFAULT 0.0200,
    "vacationDaysPerMo" DECIMAL(6,4) NOT NULL DEFAULT 2.5000,
    "aguinaldoMonthlyPct" DECIMAL(6,4) NOT NULL DEFAULT 0.0833,
    "severanceMaxMonths" INTEGER NOT NULL DEFAULT 5,
    "inssSalaryCapNio" DECIMAL(14,2),
    "minWageNio" DECIMAL(14,2),
    "irBracketsJson" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollRun" (
    "id" TEXT NOT NULL,
    "periodCode" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "totalGrossNio" DECIMAL(14,2) NOT NULL,
    "totalNetNio" DECIMAL(14,2) NOT NULL,
    "totalInssEmpNio" DECIMAL(14,2) NOT NULL,
    "totalInssPatNio" DECIMAL(14,2) NOT NULL,
    "totalInatecNio" DECIMAL(14,2) NOT NULL,
    "totalIrNio" DECIMAL(14,2) NOT NULL,
    "journalEntryId" TEXT,
    "postedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayrollItem" (
    "id" TEXT NOT NULL,
    "payrollRunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "baseSalaryNio" DECIMAL(14,2) NOT NULL,
    "commissionsNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "grossIncomeNio" DECIMAL(14,2) NOT NULL,
    "inssEmployeeNio" DECIMAL(14,2) NOT NULL,
    "irTaxNio" DECIMAL(14,2) NOT NULL,
    "employeeReceivableDeductionNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "otherDeductionsNio" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "netPayNio" DECIMAL(14,2) NOT NULL,
    "inssEmployerNio" DECIMAL(14,2) NOT NULL,
    "inatecNio" DECIMAL(14,2) NOT NULL,
    "vacationProvNio" DECIMAL(14,2) NOT NULL,
    "aguinaldoProvNio" DECIMAL(14,2) NOT NULL,
    "severanceProvNio" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "PayrollItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationOutbox" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'WHATSAPP_META',
    "customerId" TEXT,
    "milestone" TEXT,
    "groupKey" TEXT,
    "recipientPhone" TEXT NOT NULL,
    "templateName" TEXT NOT NULL,
    "templateLang" TEXT NOT NULL DEFAULT 'es',
    "payloadJson" JSONB NOT NULL,
    "shipmentId" TEXT,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "wamid" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Branch_code_key" ON "Branch"("code");

-- CreateIndex
CREATE INDEX "Branch_active_idx" ON "Branch"("active");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "UserBranch_branchId_idx" ON "UserBranch"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "UserBranch_userId_branchId_key" ON "UserBranch"("userId", "branchId");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_code_key" ON "Customer"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_phone_key" ON "Customer"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_cargotrackControlCode_key" ON "Customer"("cargotrackControlCode");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_cargotrackBoxNumber_key" ON "Customer"("cargotrackBoxNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Tariff_code_key" ON "Tariff"("code");

-- CreateIndex
CREATE INDEX "DiscountRule_scope_targetId_active_idx" ON "DiscountRule"("scope", "targetId", "active");

-- CreateIndex
CREATE INDEX "DiscountRule_customerId_idx" ON "DiscountRule"("customerId");

-- CreateIndex
CREATE INDEX "DiscountRule_tariffId_idx" ON "DiscountRule"("tariffId");

-- CreateIndex
CREATE UNIQUE INDEX "WarehouseReceipt_number_key" ON "WarehouseReceipt"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Manifest_awbNumber_key" ON "Manifest"("awbNumber");

-- CreateIndex
CREATE INDEX "Manifest_status_idx" ON "Manifest"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_idempotencyKey_key" ON "Shipment"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_trackingCode_key" ON "Shipment"("trackingCode");

-- CreateIndex
CREATE UNIQUE INDEX "Shipment_cargotrackRef_key" ON "Shipment"("cargotrackRef");

-- CreateIndex
CREATE INDEX "Shipment_branchId_idx" ON "Shipment"("branchId");

-- CreateIndex
CREATE INDEX "Shipment_warehouseReceiptId_idx" ON "Shipment"("warehouseReceiptId");

-- CreateIndex
CREATE INDEX "Shipment_manifestId_idx" ON "Shipment"("manifestId");

-- CreateIndex
CREATE INDEX "Shipment_status_branchId_idx" ON "Shipment"("status", "branchId");

-- CreateIndex
CREATE INDEX "Shipment_carrierTracking_idx" ON "Shipment"("carrierTracking");

-- CreateIndex
CREATE INDEX "Shipment_customerId_idx" ON "Shipment"("customerId");

-- CreateIndex
CREATE INDEX "Shipment_deliveryZoneId_idx" ON "Shipment"("deliveryZoneId");

-- CreateIndex
CREATE INDEX "ShipmentEvent_shipmentId_createdAt_idx" ON "ShipmentEvent"("shipmentId", "createdAt");

-- CreateIndex
CREATE INDEX "ShipmentIncident_shipmentId_idx" ON "ShipmentIncident"("shipmentId");

-- CreateIndex
CREATE INDEX "ShipmentIncident_branchId_idx" ON "ShipmentIncident"("branchId");

-- CreateIndex
CREATE INDEX "ShipmentIncident_status_idx" ON "ShipmentIncident"("status");

-- CreateIndex
CREATE INDEX "DeliveryZone_branchId_idx" ON "DeliveryZone"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryZone_branchId_name_key" ON "DeliveryZone"("branchId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryReceipt_receiptNumber_key" ON "DeliveryReceipt"("receiptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryReceipt_publicToken_key" ON "DeliveryReceipt"("publicToken");

-- CreateIndex
CREATE INDEX "DeliveryReceipt_branchId_idx" ON "DeliveryReceipt"("branchId");

-- CreateIndex
CREATE INDEX "DeliveryReceipt_customerId_idx" ON "DeliveryReceipt"("customerId");

-- CreateIndex
CREATE INDEX "DeliveryReceiptShipment_shipmentId_idx" ON "DeliveryReceiptShipment"("shipmentId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryRun_runCode_key" ON "DeliveryRun"("runCode");

-- CreateIndex
CREATE INDEX "DeliveryRun_branchId_idx" ON "DeliveryRun"("branchId");

-- CreateIndex
CREATE INDEX "DeliveryRun_courierId_idx" ON "DeliveryRun"("courierId");

-- CreateIndex
CREATE INDEX "DeliveryRun_status_idx" ON "DeliveryRun"("status");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryStop_idempotencyKey_key" ON "DeliveryStop"("idempotencyKey");

-- CreateIndex
CREATE INDEX "DeliveryStop_deliveryRunId_idx" ON "DeliveryStop"("deliveryRunId");

-- CreateIndex
CREATE INDEX "DeliveryStop_shipmentId_idx" ON "DeliveryStop"("shipmentId");

-- CreateIndex
CREATE INDEX "DeliveryStop_deliveryZoneId_idx" ON "DeliveryStop"("deliveryZoneId");

-- CreateIndex
CREATE INDEX "DeliveryStop_outcome_idx" ON "DeliveryStop"("outcome");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryStop_deliveryRunId_shipmentId_key" ON "DeliveryStop"("deliveryRunId", "shipmentId");

-- CreateIndex
CREATE INDEX "DeliveryAddressChange_shipmentId_idx" ON "DeliveryAddressChange"("shipmentId");

-- CreateIndex
CREATE INDEX "DeliveryAddressChange_oldZoneId_idx" ON "DeliveryAddressChange"("oldZoneId");

-- CreateIndex
CREATE INDEX "DeliveryAddressChange_newZoneId_idx" ON "DeliveryAddressChange"("newZoneId");

-- CreateIndex
CREATE INDEX "DeliveryAddressChange_changedById_idx" ON "DeliveryAddressChange"("changedById");

-- CreateIndex
CREATE UNIQUE INDEX "GeneralErrand_errandCode_key" ON "GeneralErrand"("errandCode");

-- CreateIndex
CREATE INDEX "GeneralErrand_branchId_idx" ON "GeneralErrand"("branchId");

-- CreateIndex
CREATE INDEX "GeneralErrand_courierId_status_idx" ON "GeneralErrand"("courierId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ExchangeRate_rateDate_key" ON "ExchangeRate"("rateDate");

-- CreateIndex
CREATE UNIQUE INDEX "AccountingPeriod_periodCode_key" ON "AccountingPeriod"("periodCode");

-- CreateIndex
CREATE UNIQUE INDEX "Account_code_key" ON "Account"("code");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_entryNumber_key" ON "JournalEntry"("entryNumber");

-- CreateIndex
CREATE UNIQUE INDEX "JournalEntry_reversedByEntryId_key" ON "JournalEntry"("reversedByEntryId");

-- CreateIndex
CREATE INDEX "JournalEntry_periodCode_entryDate_idx" ON "JournalEntry"("periodCode", "entryDate");

-- CreateIndex
CREATE INDEX "JournalEntry_sourceModule_sourceId_idx" ON "JournalEntry"("sourceModule", "sourceId");

-- CreateIndex
CREATE INDEX "JournalEntry_branchId_idx" ON "JournalEntry"("branchId");

-- CreateIndex
CREATE INDEX "JournalLine_journalEntryId_idx" ON "JournalLine"("journalEntryId");

-- CreateIndex
CREATE INDEX "JournalLine_accountId_idx" ON "JournalLine"("accountId");

-- CreateIndex
CREATE INDEX "JournalLine_employeeId_idx" ON "JournalLine"("employeeId");

-- CreateIndex
CREATE INDEX "CashRegisterSession_branchId_status_idx" ON "CashRegisterSession"("branchId", "status");

-- CreateIndex
CREATE INDEX "CashRegisterSession_cashierUserId_idx" ON "CashRegisterSession"("cashierUserId");

-- CreateIndex
CREATE INDEX "CashOverage_branchId_status_idx" ON "CashOverage"("branchId", "status");

-- CreateIndex
CREATE INDEX "CashOverage_cashSessionId_idx" ON "CashOverage"("cashSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_receiptNumber_key" ON "Payment"("receiptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_idempotencyKey_key" ON "Payment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Payment_branchId_idx" ON "Payment"("branchId");

-- CreateIndex
CREATE INDEX "Payment_cashSessionId_idx" ON "Payment"("cashSessionId");

-- CreateIndex
CREATE INDEX "Payment_customerId_idx" ON "Payment"("customerId");

-- CreateIndex
CREATE INDEX "PaymentAllocation_paymentId_idx" ON "PaymentAllocation"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentAllocation_shipmentId_idx" ON "PaymentAllocation"("shipmentId");

-- CreateIndex
CREATE INDEX "CustomerLedgerEntry_customerId_status_dueDate_idx" ON "CustomerLedgerEntry"("customerId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "CustomerLedgerEntry_branchId_idx" ON "CustomerLedgerEntry"("branchId");

-- CreateIndex
CREATE INDEX "CustomerLedgerEntry_shipmentId_idx" ON "CustomerLedgerEntry"("shipmentId");

-- CreateIndex
CREATE INDEX "CustomerLedgerEntry_paymentId_idx" ON "CustomerLedgerEntry"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_code_key" ON "Supplier"("code");

-- CreateIndex
CREATE INDEX "Payable_branchId_idx" ON "Payable"("branchId");

-- CreateIndex
CREATE INDEX "Payable_dueDate_idx" ON "Payable"("dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "Payable_supplierId_invoiceNumber_key" ON "Payable"("supplierId", "invoiceNumber");

-- CreateIndex
CREATE INDEX "BusinessExpense_branchId_expenseDate_idx" ON "BusinessExpense"("branchId", "expenseDate");

-- CreateIndex
CREATE INDEX "BusinessExpense_cashSessionId_idx" ON "BusinessExpense"("cashSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_userId_key" ON "EmployeeProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_nationalId_key" ON "EmployeeProfile"("nationalId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeProfile_inssNumber_key" ON "EmployeeProfile"("inssNumber");

-- CreateIndex
CREATE INDEX "EmployeeReceivable_employeeId_status_idx" ON "EmployeeReceivable"("employeeId", "status");

-- CreateIndex
CREATE INDEX "EmployeeReceivable_branchId_idx" ON "EmployeeReceivable"("branchId");

-- CreateIndex
CREATE INDEX "EmployeeReceivable_cashSessionId_idx" ON "EmployeeReceivable"("cashSessionId");

-- CreateIndex
CREATE INDEX "EmployeeReceivable_deliveryRunId_idx" ON "EmployeeReceivable"("deliveryRunId");

-- CreateIndex
CREATE INDEX "EmployeeReceivable_generalErrandId_idx" ON "EmployeeReceivable"("generalErrandId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceRecord_idempotencyKey_key" ON "AttendanceRecord"("idempotencyKey");

-- CreateIndex
CREATE INDEX "AttendanceRecord_employeeId_recordedAt_idx" ON "AttendanceRecord"("employeeId", "recordedAt");

-- CreateIndex
CREATE INDEX "AttendanceRecord_branchId_recordedAt_idx" ON "AttendanceRecord"("branchId", "recordedAt");

-- CreateIndex
CREATE INDEX "AttendanceRecord_outOfGeofenceFlag_idx" ON "AttendanceRecord"("outOfGeofenceFlag");

-- CreateIndex
CREATE INDEX "AttendanceRecord_lowAccuracyFlag_idx" ON "AttendanceRecord"("lowAccuracyFlag");

-- CreateIndex
CREATE INDEX "LeaveRequest_employeeId_status_idx" ON "LeaveRequest"("employeeId", "status");

-- CreateIndex
CREATE INDEX "PayrollConfig_effectiveFrom_idx" ON "PayrollConfig"("effectiveFrom");

-- CreateIndex
CREATE INDEX "PayrollRun_periodCode_idx" ON "PayrollRun"("periodCode");

-- CreateIndex
CREATE INDEX "PayrollItem_payrollRunId_idx" ON "PayrollItem"("payrollRunId");

-- CreateIndex
CREATE INDEX "PayrollItem_employeeId_idx" ON "PayrollItem"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationOutbox_wamid_key" ON "NotificationOutbox"("wamid");

-- CreateIndex
CREATE INDEX "NotificationOutbox_status_nextRetryAt_idx" ON "NotificationOutbox"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "NotificationOutbox_groupKey_idx" ON "NotificationOutbox"("groupKey");

-- CreateIndex
CREATE INDEX "NotificationOutbox_customerId_idx" ON "NotificationOutbox"("customerId");

-- CreateIndex
CREATE INDEX "NotificationOutbox_shipmentId_idx" ON "NotificationOutbox"("shipmentId");

-- AddForeignKey
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_tariffId_fkey" FOREIGN KEY ("tariffId") REFERENCES "Tariff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscountRule" ADD CONSTRAINT "DiscountRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_warehouseReceiptId_fkey" FOREIGN KEY ("warehouseReceiptId") REFERENCES "WarehouseReceipt"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_manifestId_fkey" FOREIGN KEY ("manifestId") REFERENCES "Manifest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_tariffId_fkey" FOREIGN KEY ("tariffId") REFERENCES "Tariff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_deliveryZoneId_fkey" FOREIGN KEY ("deliveryZoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentEvent" ADD CONSTRAINT "ShipmentEvent_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentIncident" ADD CONSTRAINT "ShipmentIncident_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShipmentIncident" ADD CONSTRAINT "ShipmentIncident_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryZone" ADD CONSTRAINT "DeliveryZone_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryReceipt" ADD CONSTRAINT "DeliveryReceipt_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryReceipt" ADD CONSTRAINT "DeliveryReceipt_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryReceiptShipment" ADD CONSTRAINT "DeliveryReceiptShipment_deliveryReceiptId_fkey" FOREIGN KEY ("deliveryReceiptId") REFERENCES "DeliveryReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryReceiptShipment" ADD CONSTRAINT "DeliveryReceiptShipment_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryRun" ADD CONSTRAINT "DeliveryRun_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_deliveryRunId_fkey" FOREIGN KEY ("deliveryRunId") REFERENCES "DeliveryRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryStop" ADD CONSTRAINT "DeliveryStop_deliveryZoneId_fkey" FOREIGN KEY ("deliveryZoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddressChange" ADD CONSTRAINT "DeliveryAddressChange_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddressChange" ADD CONSTRAINT "DeliveryAddressChange_oldZoneId_fkey" FOREIGN KEY ("oldZoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddressChange" ADD CONSTRAINT "DeliveryAddressChange_newZoneId_fkey" FOREIGN KEY ("newZoneId") REFERENCES "DeliveryZone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAddressChange" ADD CONSTRAINT "DeliveryAddressChange_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneralErrand" ADD CONSTRAINT "GeneralErrand_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GeneralErrand" ADD CONSTRAINT "GeneralErrand_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_periodCode_fkey" FOREIGN KEY ("periodCode") REFERENCES "AccountingPeriod"("periodCode") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_reversedByEntryId_fkey" FOREIGN KEY ("reversedByEntryId") REFERENCES "JournalEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashRegisterSession" ADD CONSTRAINT "CashRegisterSession_cashierUserId_fkey" FOREIGN KEY ("cashierUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashOverage" ADD CONSTRAINT "CashOverage_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashOverage" ADD CONSTRAINT "CashOverage_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashOverage" ADD CONSTRAINT "CashOverage_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentTender" ADD CONSTRAINT "PaymentTender_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAllocation" ADD CONSTRAINT "PaymentAllocation_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLedgerEntry" ADD CONSTRAINT "CustomerLedgerEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLedgerEntry" ADD CONSTRAINT "CustomerLedgerEntry_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLedgerEntry" ADD CONSTRAINT "CustomerLedgerEntry_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLedgerEntry" ADD CONSTRAINT "CustomerLedgerEntry_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payable" ADD CONSTRAINT "Payable_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessExpense" ADD CONSTRAINT "BusinessExpense_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessExpense" ADD CONSTRAINT "BusinessExpense_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeProfile" ADD CONSTRAINT "EmployeeProfile_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeReceivable" ADD CONSTRAINT "EmployeeReceivable_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeReceivable" ADD CONSTRAINT "EmployeeReceivable_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeReceivable" ADD CONSTRAINT "EmployeeReceivable_cashSessionId_fkey" FOREIGN KEY ("cashSessionId") REFERENCES "CashRegisterSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeReceivable" ADD CONSTRAINT "EmployeeReceivable_deliveryRunId_fkey" FOREIGN KEY ("deliveryRunId") REFERENCES "DeliveryRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeReceivable" ADD CONSTRAINT "EmployeeReceivable_generalErrandId_fkey" FOREIGN KEY ("generalErrandId") REFERENCES "GeneralErrand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollItem" ADD CONSTRAINT "PayrollItem_payrollRunId_fkey" FOREIGN KEY ("payrollRunId") REFERENCES "PayrollRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollItem" ADD CONSTRAINT "PayrollItem_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "EmployeeProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationOutbox" ADD CONSTRAINT "NotificationOutbox_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Integrity checks (AUD-001/AUD-008/T03)
-- DeliveryReceipt.receiptNumber prefix (REC-LOTE-/REC-RUTA-) is intentionally validated in the service layer; this migration does not encode a prefix CHECK.
ALTER TABLE "JournalEntry"
  ADD CONSTRAINT chk_journal_entry_reversed_requires_reversal
  CHECK (status <> 'REVERSED' OR "reversedByEntryId" IS NOT NULL);

ALTER TABLE "JournalLine"
  ADD CONSTRAINT chk_journal_line_non_negative CHECK ("debitBase" >= 0 AND "creditBase" >= 0),
  ADD CONSTRAINT chk_journal_line_one_side CHECK (("debitBase" > 0 AND "creditBase" = 0) OR ("creditBase" > 0 AND "debitBase" = 0));

ALTER TABLE "Payment"
  ADD CONSTRAINT chk_payment_total_non_negative CHECK ("totalAppliedNio" >= 0);

ALTER TABLE "PaymentTender"
  ADD CONSTRAINT chk_payment_tender_non_negative CHECK ("amountOrig" >= 0 AND "amountBaseNio" >= 0 AND "exchangeRate" > 0);

ALTER TABLE "PaymentAllocation"
  ADD CONSTRAINT chk_payment_allocation_non_negative CHECK ("allocatedBaseNio" >= 0);

ALTER TABLE "CashRegisterSession"
  ADD CONSTRAINT chk_cash_session_non_negative CHECK (
    "openingCashNio" >= 0 AND "openingCashUsd" >= 0
    AND "expectedCashNio" >= 0 AND "expectedCashUsd" >= 0
    AND ("countedCashNio" IS NULL OR "countedCashNio" >= 0)
    AND ("countedCashUsd" IS NULL OR "countedCashUsd" >= 0)
  );

-- Deferred balance check on journal lines (exact to §6.1)
CREATE OR REPLACE FUNCTION fn_verify_journal_entry_balance()
RETURNS TRIGGER AS $$
DECLARE
  v_entry_id TEXT;
  v_debit    NUMERIC(14,2);
  v_credit   NUMERIC(14,2);
  v_count    INT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_entry_id := OLD."journalEntryId";
  ELSE
    v_entry_id := NEW."journalEntryId";
  END IF;

  SELECT COALESCE(SUM("debitBase"), 0), COALESCE(SUM("creditBase"), 0), COUNT(*)
    INTO v_debit, v_credit, v_count
    FROM "JournalLine"
   WHERE "journalEntryId" = v_entry_id;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'Asiento contable % debe tener al menos 2 líneas', v_entry_id;
  END IF;

  IF v_debit <> v_credit THEN
    RAISE EXCEPTION 'Asiento contable % descuadrado: Debe=% Haber=%', v_entry_id, v_debit, v_credit;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_verify_journal_entry_balance
AFTER INSERT OR UPDATE OR DELETE ON "JournalLine"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_verify_journal_entry_balance();

-- Entry-level deferred check closes the zero-line hole: COMMIT fails when no line queued a check
CREATE OR REPLACE FUNCTION fn_verify_journal_entry_on_create()
RETURNS TRIGGER AS $$
DECLARE
  v_debit  NUMERIC(14,2);
  v_credit NUMERIC(14,2);
  v_count  INT;
BEGIN
  SELECT COALESCE(SUM("debitBase"), 0), COALESCE(SUM("creditBase"), 0), COUNT(*)
    INTO v_debit, v_credit, v_count
    FROM "JournalLine"
   WHERE "journalEntryId" = NEW.id;

  IF v_count < 2 THEN
    RAISE EXCEPTION 'Asiento contable % debe tener al menos 2 líneas', NEW.id;
  END IF;

  IF v_debit <> v_credit THEN
    RAISE EXCEPTION 'Asiento contable % descuadrado: Debe=% Haber=%', NEW.id, v_debit, v_credit;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_verify_journal_entry_on_create
AFTER INSERT ON "JournalEntry"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION fn_verify_journal_entry_on_create();

-- Lines may only be inserted while their parent entry is created in the same transaction
CREATE OR REPLACE FUNCTION fn_guard_journal_line_insert()
RETURNS TRIGGER AS $$
DECLARE
  v_status        "EntryStatus";
  v_period_code   TEXT;
  v_entry_xmin    BIGINT;
  v_period_status "PeriodStatus";
BEGIN
  SELECT "status", "periodCode", xmin::text::bigint
    INTO v_status, v_period_code, v_entry_xmin
    FROM "JournalEntry"
   WHERE id = NEW."journalEntryId"
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Asiento contable % no existe', NEW."journalEntryId";
  END IF;

  IF v_status <> 'POSTED' THEN
    RAISE EXCEPTION 'Solo se permiten líneas para asientos POSTED';
  END IF;

  SELECT status INTO v_period_status
    FROM "AccountingPeriod"
   WHERE "periodCode" = v_period_code;

  IF v_period_status = 'CLOSED' THEN
    RAISE EXCEPTION 'No se permiten líneas de asiento en un período cerrado (%)', v_period_code;
  END IF;

  IF v_entry_xmin <> (txid_current() % 4294967296) THEN
    RAISE EXCEPTION 'No se pueden agregar líneas a un asiento ya registrado (%)', NEW."journalEntryId";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_journal_line_insert
BEFORE INSERT ON "JournalLine"
FOR EACH ROW EXECUTE FUNCTION fn_guard_journal_line_insert();

-- Immutability: only POSTED -> REVERSED with reversedByEntryId is allowed (AUD-008)
CREATE OR REPLACE FUNCTION fn_prevent_journal_entry_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Prohibido eliminar asientos contables. Utilice un contra-asiento de reversión.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'POSTED' AND NEW.status = 'REVERSED'
       AND NEW."reversedByEntryId" IS NOT NULL
       AND NEW."entryNumber" = OLD."entryNumber"
       AND NEW."entryDate" = OLD."entryDate"
       AND NEW."periodCode" = OLD."periodCode"
       AND NEW."branchId" = OLD."branchId"
       AND NEW."sourceModule" = OLD."sourceModule"
       AND NEW."sourceId" = OLD."sourceId"
       AND NEW.description = OLD.description
       AND NEW."createdById" = OLD."createdById"
       AND NEW."createdAt" = OLD."createdAt" THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Los asientos contables son inmutables; solo se admite transición POSTED -> REVERSED.';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fn_prevent_journal_line_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Las líneas de asientos contables son inmutables. Utilice un contra-asiento de reversión.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_immutable_journal_entry
BEFORE UPDATE OR DELETE ON "JournalEntry"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_journal_entry_mutation();

CREATE TRIGGER trg_no_mutate_journal_line
BEFORE UPDATE OR DELETE ON "JournalLine"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_journal_line_mutation();

-- Block journal entries in CLOSED accounting periods (AUD-008)
CREATE OR REPLACE FUNCTION fn_prevent_journal_in_closed_period()
RETURNS TRIGGER AS $$
DECLARE
  v_status "PeriodStatus";
BEGIN
  -- An audit-only POSTED -> REVERSED transition is allowed on historical entries;
  -- the contra-entry itself must be inserted in an OPEN period.
  IF TG_OP = 'UPDATE' AND OLD.status = 'POSTED' AND NEW.status = 'REVERSED' THEN
    RETURN NEW;
  END IF;

  SELECT status INTO v_status
    FROM "AccountingPeriod"
   WHERE "periodCode" = NEW."periodCode";

  IF v_status = 'CLOSED' THEN
    RAISE EXCEPTION 'No se permiten asientos en un período cerrado (%)', NEW."periodCode";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_journal_entry_closed_period
BEFORE INSERT OR UPDATE ON "JournalEntry"
FOR EACH ROW EXECUTE FUNCTION fn_prevent_journal_in_closed_period();

-- Only one main branch allowed
CREATE UNIQUE INDEX "uq_branch_single_main" ON "Branch" ("isMain") WHERE "isMain" = true;
