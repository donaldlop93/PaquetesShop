import { Prisma, type PaymentMode, type PrismaClient, type ReconciliationStatus, type ServiceModality, type ShipmentStatus } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { writeAuditLog } from './audit.service.js';
import { quoteShipment, type ShipmentQuote } from './pricing.service.js';

export interface WarehouseReceiptInput {
  number: string;
  pieces: number;
  grossWeightLb: string | number;
  notes?: string | null;
}

export interface CreateShipmentInput {
  idempotencyKey: string;
  branchId: string;
  customerId?: string | null;
  tariffId: string;
  weightLb: string | number;
  lengthIn?: string | number | null;
  widthIn?: string | number | null;
  heightIn?: string | number | null;
  isSpecialArticle?: boolean;
  declaredValueUsd?: string | number | null;
  codAmountNio?: string | number | null;
  paymentMode?: PaymentMode;
  description: string;
  warehouseReceipt?: WarehouseReceiptInput | null;
  carrierTracking?: string | null;
}

interface NormalizedShipmentInput {
  idempotencyKey: string;
  branchId: string;
  customerId: string | null;
  tariffId: string;
  weightLb: string;
  lengthIn: string | null;
  widthIn: string | null;
  heightIn: string | null;
  isSpecialArticle: boolean;
  declaredValueUsd: string | null;
  codAmountNio: string;
  paymentMode: PaymentMode;
  description: string;
  warehouseReceiptNumber: string | null;
  warehouseReceipt: WarehouseReceiptInput | null;
  carrierTracking: string | null;
}

export const shipmentInclude = {
  warehouseReceipt: true,
  events: { orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.ShipmentInclude;

export type ShipmentDetail = Prisma.ShipmentGetPayload<{ include: typeof shipmentInclude }>;

function parsePositiveDecimal(value: string | number, field: string, maxDecimals: number, max: string): string {
  try {
    const decimal = roundHalfUp(toDecimal(value), maxDecimals);
    if (!decimal.isFinite() || !decimal.isPositive() || decimal.gt(max)) throw new Error('range');
    return decimal.toFixed(maxDecimals);
  } catch {
    throw new HttpError(422, `INVALID_${field}`);
  }
}

function parseNonNegativeDecimal(value: string | number | null | undefined, field: string, maxDecimals: number, max: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const decimal = roundHalfUp(toDecimal(value), maxDecimals);
    if (!decimal.isFinite() || decimal.isNegative() || decimal.gt(max)) throw new Error('range');
    return decimal.toFixed(maxDecimals);
  } catch {
    throw new HttpError(422, `INVALID_${field}`);
  }
}

function parseOptionalPositiveDecimal(value: string | number | null | undefined, field: string, maxDecimals: number, max: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  return parsePositiveDecimal(value, field, maxDecimals, max);
}

function normalizeInput(input: CreateShipmentInput): NormalizedShipmentInput {
  const description = input.description.trim();
  if (description.length < 3 || description.length > 300) {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
  const warehouseReceipt = input.warehouseReceipt
    ? {
        number: input.warehouseReceipt.number.trim().toUpperCase(),
        pieces: input.warehouseReceipt.pieces,
        grossWeightLb: parseNonNegativeDecimal(input.warehouseReceipt.grossWeightLb, 'GROSS_WEIGHT', 4, '99999999.9999') ?? '0.0000',
        notes: input.warehouseReceipt.notes?.trim() || null,
      }
    : null;
  if (warehouseReceipt) {
    if (!/^[A-Z0-9-]{3,40}$/.test(warehouseReceipt.number)) throw new HttpError(422, 'INVALID_WAREHOUSE_RECEIPT');
    if (!Number.isInteger(warehouseReceipt.pieces) || warehouseReceipt.pieces < 1 || warehouseReceipt.pieces > 99999) {
      throw new HttpError(422, 'INVALID_WAREHOUSE_RECEIPT');
    }
  }
  return {
    idempotencyKey: input.idempotencyKey,
    branchId: input.branchId,
    customerId: input.customerId ?? null,
    tariffId: input.tariffId,
    weightLb: parsePositiveDecimal(input.weightLb, 'WEIGHT', 4, '5000'),
    lengthIn: parseOptionalPositiveDecimal(input.lengthIn, 'DIMENSIONS', 2, '999.99'),
    widthIn: parseOptionalPositiveDecimal(input.widthIn, 'DIMENSIONS', 2, '999.99'),
    heightIn: parseOptionalPositiveDecimal(input.heightIn, 'DIMENSIONS', 2, '999.99'),
    isSpecialArticle: input.isSpecialArticle ?? false,
    declaredValueUsd: parseNonNegativeDecimal(input.declaredValueUsd, 'DECLARED_VALUE', 2, '9999999999.99'),
    codAmountNio: parseNonNegativeDecimal(input.codAmountNio, 'COD_AMOUNT', 2, '999999999999.99') ?? '0.00',
    paymentMode: input.paymentMode ?? 'FREIGHT_COLLECT',
    description,
    warehouseReceiptNumber: warehouseReceipt?.number ?? null,
    warehouseReceipt,
    carrierTracking: input.carrierTracking?.trim() || null,
  };
}

function sameRequest(existing: ShipmentDetail, input: NormalizedShipmentInput): boolean {
  return (
    existing.branchId === input.branchId &&
    (existing.customerId ?? null) === input.customerId &&
    (existing.tariffId ?? null) === input.tariffId &&
    existing.declaredWeightLb.toFixed(4) === input.weightLb &&
    (existing.lengthIn?.toFixed(2) ?? null) === input.lengthIn &&
    (existing.widthIn?.toFixed(2) ?? null) === input.widthIn &&
    (existing.heightIn?.toFixed(2) ?? null) === input.heightIn &&
    existing.isSpecialArticle === input.isSpecialArticle &&
    (existing.declaredValueUsd?.toFixed(2) ?? null) === input.declaredValueUsd &&
    existing.codAmountNio.toFixed(2) === input.codAmountNio &&
    existing.paymentMode === input.paymentMode &&
    existing.description === input.description &&
    (existing.carrierTracking ?? null) === input.carrierTracking &&
    (existing.warehouseReceipt?.number ?? null) === input.warehouseReceiptNumber
  );
}

async function resolveExisting(
  existing: ShipmentDetail,
  input: NormalizedShipmentInput,
): Promise<{ shipment: ShipmentDetail; replayed: boolean }> {
  if (!sameRequest(existing, input)) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT');
  return { shipment: existing, replayed: true };
}

export async function createShipment(
  prisma: PrismaClient,
  rawInput: CreateShipmentInput,
  userId: string,
  ipAddress?: string | null,
): Promise<{ shipment: ShipmentDetail; replayed: boolean }> {
  const input = normalizeInput(rawInput);

  const preExisting = await prisma.shipment.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: shipmentInclude,
  });
  if (preExisting) return resolveExisting(preExisting, input);

  const branch = await prisma.branch.findUnique({ where: { id: input.branchId } });
  if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND');
  if (!branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');

  const quote = await quoteShipment(prisma, {
    tariffId: input.tariffId,
    weightLb: input.weightLb,
    customerId: input.customerId,
    isSpecialArticle: input.isSpecialArticle,
  });
  if (quote.tariff.modality !== 'AIR' && quote.tariff.modality !== 'MAR' && quote.tariff.modality !== 'NATIONAL') {
    throw new HttpError(422, 'INVALID_TARIFF_MODALITY');
  }
  const modality = quote.tariff.modality as ServiceModality;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`shipment-idempotency:${input.idempotencyKey}`}))::text AS lock`;
    const existing = await tx.shipment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: shipmentInclude,
    });
    if (existing) return resolveExisting(existing, input);

    const customer = input.customerId
      ? await tx.customer.findUnique({ where: { id: input.customerId } })
      : null;
    if (input.customerId && !customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');

    let warehouseReceiptId: string | null = null;
    if (input.warehouseReceipt) {
      const wrInput = input.warehouseReceipt;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouse-receipt:${wrInput.number}`}))::text AS lock`;
      const existingReceipt = await tx.warehouseReceipt.findUnique({ where: { number: wrInput.number } });
      if (existingReceipt) {
        warehouseReceiptId = existingReceipt.id;
      } else {
        const receipt = await tx.warehouseReceipt.create({
          data: {
            number: wrInput.number,
            pieces: wrInput.pieces,
            grossWeight: wrInput.grossWeightLb,
            notes: wrInput.notes ?? null,
          },
        });
        warehouseReceiptId = receipt.id;
      }
    }

    const prefixModality = modality === 'NATIONAL' ? 'NAC' : modality;
    const trackingPrefix = `PJ-${prefixModality}-`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`shipment-tracking:${prefixModality}`}))::text AS lock`;
    let sequence = (await tx.shipment.count({ where: { trackingCode: { startsWith: trackingPrefix } } })) + 1;
    let trackingCode = `${trackingPrefix}${String(sequence).padStart(5, '0')}`;
    while (await tx.shipment.findUnique({ where: { trackingCode }, select: { id: true } })) {
      sequence += 1;
      trackingCode = `${trackingPrefix}${String(sequence).padStart(5, '0')}`;
    }

    const shipment = await tx.shipment.create({
      data: {
        idempotencyKey: input.idempotencyKey,
        trackingCode,
        warehouseReceiptId,
        carrierTracking: input.carrierTracking,
        branchId: input.branchId,
        customerId: input.customerId,
        tariffId: quote.tariff.id,
        modality,
        declaredWeightLb: input.weightLb,
        lengthIn: input.lengthIn,
        widthIn: input.widthIn,
        heightIn: input.heightIn,
        isSpecialArticle: input.isSpecialArticle,
        specialFeeAmount: quote.specialFeeOriginal,
        declaredValueUsd: input.declaredValueUsd,
        description: input.description,
        currency: quote.currency,
        exchangeRateUsed: quote.exchangeRateUsed,
        tariffRateSnapshot: quote.ratePerLb,
        isTaxableSnapshot: quote.tariff.isTaxable,
        discountPercent: quote.discountPercent,
        discountAmountNio: quote.discountAmountNio,
        discountAmountUsd: quote.discountAmountUsd,
        subtotalOriginal: quote.subtotalOriginal,
        taxOriginal: quote.taxOriginal,
        totalOriginal: quote.totalOriginal,
        totalBaseNio: quote.totalNio,
        codAmountNio: input.codAmountNio,
        paymentMode: input.paymentMode,
        status: 'REGISTRADO',
        deliveryAddress: customer?.address ?? null,
        whatsappOptIn: customer?.whatsappOptIn ?? false,
        whatsappOptInAt: customer?.whatsappOptIn ? customer.whatsappOptInAt : null,
        createdById: userId,
        events: {
          create: {
            fromStatus: null,
            toStatus: 'REGISTRADO',
            location: branch.code,
            notes: 'Guía registrada',
            createdById: userId,
          },
        },
      },
      include: shipmentInclude,
    });

    await writeAuditLog(tx, {
      userId,
      action: 'SHIPMENT_CREATED',
      entityType: 'Shipment',
      entityId: shipment.id,
      metadata: {
        trackingCode,
        branchId: input.branchId,
        tariffId: quote.tariff.id,
        totalBaseNio: quote.totalNio,
        replayed: false,
      },
      ipAddress,
    });

    return { shipment, replayed: false };
  });
}

function fixed(value: { toFixed(decimals: number): string } | null | undefined, decimals: number): string | null {
  return value ? value.toFixed(decimals) : null;
}

export function serializeShipment(shipment: ShipmentDetail) {
  return {
    id: shipment.id,
    trackingCode: shipment.trackingCode,
    cargotrackRef: shipment.cargotrackRef,
    warehouseReceiptId: shipment.warehouseReceiptId,
    warehouseReceipt: shipment.warehouseReceipt
      ? {
          id: shipment.warehouseReceipt.id,
          number: shipment.warehouseReceipt.number,
          pieces: shipment.warehouseReceipt.pieces,
          grossWeight: shipment.warehouseReceipt.grossWeight.toFixed(4),
          notes: shipment.warehouseReceipt.notes,
          createdAt: shipment.warehouseReceipt.createdAt.toISOString(),
          updatedAt: shipment.warehouseReceipt.updatedAt.toISOString(),
        }
      : null,
    carrierTracking: shipment.carrierTracking,
    manifestId: shipment.manifestId,
    reconciliationStatus: shipment.reconciliationStatus,
    branchId: shipment.branchId,
    customerId: shipment.customerId,
    tariffId: shipment.tariffId,
    modality: shipment.modality,
    declaredWeightLb: shipment.declaredWeightLb.toFixed(4),
    verifiedWeightLb: fixed(shipment.verifiedWeightLb, 4),
    weightDifferenceLb: fixed(shipment.weightDifferenceLb, 4),
    weightVerifiedAt: shipment.weightVerifiedAt?.toISOString() ?? null,
    weightVerifiedById: shipment.weightVerifiedById,
    lengthIn: fixed(shipment.lengthIn, 2),
    widthIn: fixed(shipment.widthIn, 2),
    heightIn: fixed(shipment.heightIn, 2),
    isSpecialArticle: shipment.isSpecialArticle,
    specialFeeAmount: shipment.specialFeeAmount.toFixed(2),
    declaredValueUsd: fixed(shipment.declaredValueUsd, 2),
    description: shipment.description,
    currency: shipment.currency,
    exchangeRateUsed: shipment.exchangeRateUsed.toFixed(4),
    tariffRateSnapshot: fixed(shipment.tariffRateSnapshot, 4),
    isTaxableSnapshot: shipment.isTaxableSnapshot,
    discountPercent: shipment.discountPercent.toFixed(2),
    discountAmountNio: shipment.discountAmountNio.toFixed(2),
    discountAmountUsd: shipment.discountAmountUsd.toFixed(2),
    subtotalOriginal: shipment.subtotalOriginal.toFixed(2),
    taxOriginal: shipment.taxOriginal.toFixed(2),
    totalOriginal: shipment.totalOriginal.toFixed(2),
    totalBaseNio: shipment.totalBaseNio.toFixed(2),
    paidBaseNio: shipment.paidBaseNio.toFixed(2),
    codAmountNio: shipment.codAmountNio.toFixed(2),
    codCollectedNio: shipment.codCollectedNio.toFixed(2),
    paymentMode: shipment.paymentMode,
    status: shipment.status,
    arrivedWarehouseAt: shipment.arrivedWarehouseAt?.toISOString() ?? null,
    enteredJinotegaAt: shipment.enteredJinotegaAt?.toISOString() ?? null,
    abandonedAt: shipment.abandonedAt?.toISOString() ?? null,
    deliveryAddress: shipment.deliveryAddress,
    deliveryZoneId: shipment.deliveryZoneId,
    deliveryFeeNio: shipment.deliveryFeeNio.toFixed(2),
    deliveryAttemptCount: shipment.deliveryAttemptCount,
    deliveryChannel: shipment.deliveryChannel,
    deliveredByUserId: shipment.deliveredByUserId,
    receivedByName: shipment.receivedByName,
    receivedByDocument: shipment.receivedByDocument,
    deliveryNotes: shipment.deliveryNotes,
    deliveredAt: shipment.deliveredAt?.toISOString() ?? null,
    deliveryLat: fixed(shipment.deliveryLat, 7),
    deliveryLng: fixed(shipment.deliveryLng, 7),
    proofPhotoUrl: shipment.proofPhotoUrl,
    whatsappOptIn: shipment.whatsappOptIn,
    whatsappOptInAt: shipment.whatsappOptInAt?.toISOString() ?? null,
    whatsappOptOutAt: shipment.whatsappOptOutAt?.toISOString() ?? null,
    cancelledAt: shipment.cancelledAt?.toISOString() ?? null,
    cancellationReason: shipment.cancellationReason,
    version: shipment.version,
    createdById: shipment.createdById,
    createdAt: shipment.createdAt.toISOString(),
    updatedAt: shipment.updatedAt.toISOString(),
    events: shipment.events.map((event) => ({
      id: event.id,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      location: event.location,
      notes: event.notes,
      createdById: event.createdById,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

export interface ListShipmentsInput {
  branchId?: string;
  allowedBranchIds?: string[];
  status?: ShipmentStatus;
  reconciliationStatus?: ReconciliationStatus;
  customerId?: string;
  search?: string;
  page: number;
  limit: number;
}

export async function listShipments(
  prisma: PrismaClient,
  input: ListShipmentsInput,
): Promise<{ shipments: ShipmentDetail[]; total: number }> {
  const where: Prisma.ShipmentWhereInput = {};
  if (input.branchId) {
    where.branchId = input.branchId;
  } else if (input.allowedBranchIds) {
    where.branchId = { in: input.allowedBranchIds };
  }
  if (input.status) where.status = input.status;
  if (input.reconciliationStatus) where.reconciliationStatus = input.reconciliationStatus;
  if (input.customerId) where.customerId = input.customerId;
  if (input.search) {
    const term = input.search.trim();
    where.OR = [
      { trackingCode: { contains: term, mode: 'insensitive' } },
      { description: { contains: term, mode: 'insensitive' } },
      { carrierTracking: { contains: term, mode: 'insensitive' } },
      { cargotrackRef: { contains: term, mode: 'insensitive' } },
      { warehouseReceipt: { number: { contains: term, mode: 'insensitive' } } },
      { customer: { fullName: { contains: term, mode: 'insensitive' } } },
    ];
    const phoneTerm = term.replace(/\D+/g, '');
    if (phoneTerm.length >= 3) where.OR.push({ customer: { phone: { contains: phoneTerm } } });
  }
  const skip = (input.page - 1) * input.limit;
  const [shipments, total] = await Promise.all([
    prisma.shipment.findMany({
      where,
      include: shipmentInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: input.limit,
    }),
    prisma.shipment.count({ where }),
  ]);
  return { shipments, total };
}

export async function listPendingShipments(
  prisma: PrismaClient,
  input: { branchId: string; customerId: string },
): Promise<ShipmentDetail[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Shipment"
    WHERE "branchId" = ${input.branchId}
      AND "customerId" = ${input.customerId}
      AND "status" NOT IN ('ANULADO', 'ABANDONADO')
      AND "totalBaseNio" > "paidBaseNio"
    ORDER BY "createdAt" ASC, "id" ASC
    LIMIT 500
  `;
  if (rows.length === 0) return [];
  const shipments = await prisma.shipment.findMany({
    where: { id: { in: rows.map((row) => row.id) } },
    include: shipmentInclude,
  });
  const byId = new Map(shipments.map((shipment) => [shipment.id, shipment]));
  return rows
    .map((row) => byId.get(row.id))
    .filter((shipment): shipment is ShipmentDetail => shipment !== undefined);
}

export async function getShipment(prisma: PrismaClient, id: string): Promise<ShipmentDetail> {
  const shipment = await prisma.shipment.findUnique({ where: { id }, include: shipmentInclude });
  if (!shipment) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');
  return shipment;
}

const NON_CANCELLABLE_STATUSES: ShipmentStatus[] = [
  'ENTREGADO',
  'DEVUELTO',
  'ABANDONADO',
  'EN_RUTA_ENTREGA',
];

export interface CancelShipmentInput {
  reason: string;
  userId: string;
  ipAddress?: string | null;
}

export async function cancelShipment(
  prisma: PrismaClient,
  id: string,
  input: CancelShipmentInput,
): Promise<ShipmentDetail> {
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 300) throw new HttpError(400, 'VALIDATION_ERROR');

  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Shipment" WHERE "id" = ${id} FOR UPDATE
    `;
    if (!locked.length) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');
    const shipment = await tx.shipment.findUniqueOrThrow({
      where: { id },
      include: { warehouseReceipt: true, events: true, branch: { select: { code: true } } },
    });
    if (shipment.status === 'ANULADO') throw new HttpError(409, 'SHIPMENT_ALREADY_CANCELLED');
    if (NON_CANCELLABLE_STATUSES.includes(shipment.status)) {
      throw new HttpError(409, 'SHIPMENT_NOT_CANCELLABLE');
    }
    const allocationCount = await tx.paymentAllocation.count({ where: { shipmentId: id } });
    if (shipment.paidBaseNio.gt(0) || allocationCount > 0) {
      throw new HttpError(409, 'CANCEL_PAID_REQUIRES_REFUND');
    }

    const updated = await tx.shipment.update({
      where: { id },
      data: {
        status: 'ANULADO',
        cancelledAt: new Date(),
        cancellationReason: reason,
        version: { increment: 1 },
      },
    });
    await tx.shipmentEvent.create({
      data: {
        shipmentId: id,
        fromStatus: shipment.status,
        toStatus: 'ANULADO',
        location: shipment.branch.code,
        notes: reason,
        createdById: input.userId,
      },
    });
    await writeAuditLog(tx, {
      userId: input.userId,
      action: 'SHIPMENT_CANCELLED',
      entityType: 'Shipment',
      entityId: id,
      metadata: { trackingCode: updated.trackingCode, fromStatus: shipment.status, reason },
      ipAddress: input.ipAddress,
    });
    return tx.shipment.findUniqueOrThrow({ where: { id }, include: shipmentInclude });
  });
}

export type { ShipmentQuote };
