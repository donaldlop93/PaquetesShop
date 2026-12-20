import crypto from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { writeAuditLog } from './audit.service.js';
import { enqueueMilestoneNotification } from './whatsapp.service.js';

const batchReceiptInclude = {
  shipments: {
    include: {
      shipment: {
        select: {
          id: true,
          trackingCode: true,
          modality: true,
          status: true,
          declaredWeightLb: true,
          verifiedWeightLb: true,
          totalBaseNio: true,
          paidBaseNio: true,
          deliveredAt: true,
        },
      },
    },
  },
} satisfies Prisma.DeliveryReceiptInclude;

type BatchReceipt = Prisma.DeliveryReceiptGetPayload<{ include: typeof batchReceiptInclude }>;

export interface BatchDeliverInput {
  idempotencyKey: string;
  customerId: string;
  branchId?: string;
  shipmentIds: string[];
  receivedByName: string;
  receivedByDocument?: string | null;
  deliveryNotes?: string | null;
}

function serializeBatchReceipt(receipt: BatchReceipt) {
  return {
    id: receipt.id,
    receiptNumber: receipt.receiptNumber,
    publicToken: receipt.publicToken,
    issuedAt: receipt.issuedAt.toISOString(),
    channel: receipt.channel,
    provisional: receipt.provisional,
    snapshot: receipt.snapshot,
    shipments: receipt.shipments.map(({ shipment }) => ({
      id: shipment.id,
      trackingCode: shipment.trackingCode,
      modality: shipment.modality,
      status: shipment.status,
      weightLb: (shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(2),
      totalBaseNio: shipment.totalBaseNio.toFixed(2),
      paidBaseNio: shipment.paidBaseNio.toFixed(2),
      deliveredAt: shipment.deliveredAt ? shipment.deliveredAt.toISOString() : null,
    })),
  };
}

export async function batchDeliverShipments(
  prisma: PrismaClient,
  input: BatchDeliverInput,
  actor: AuthContext,
  ipAddress: string | null,
) {
  const uniqueIds = [...new Set(input.shipmentIds)].sort();
  if (uniqueIds.length !== input.shipmentIds.length) throw new HttpError(422, 'DUPLICATE_SHIPMENT_IN_BATCH');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`batch-deliver:${input.idempotencyKey}`}))::text AS lock`;
    const existing = await tx.deliveryReceipt.findUnique({
      where: { batchIdempotencyKey: input.idempotencyKey },
      include: batchReceiptInclude,
    });
    if (existing) return { receipt: existing, replayed: true };

    for (const shipmentId of uniqueIds) {
      await tx.$queryRaw`SELECT "id" FROM "Shipment" WHERE "id" = ${shipmentId} FOR UPDATE`;
    }
    const shipments = await tx.shipment.findMany({
      where: { id: { in: uniqueIds } },
      include: { customer: { select: { id: true, fullName: true, phone: true } } },
    });
    if (shipments.length !== uniqueIds.length) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');

    const customerIds = new Set(shipments.map((shipment) => shipment.customerId));
    if (customerIds.size !== 1 || !customerIds.has(input.customerId)) {
      throw new HttpError(422, 'MIXED_CUSTOMER_BATCH');
    }
    const branchIds = new Set(shipments.map((shipment) => shipment.branchId));
    if (branchIds.size !== 1) throw new HttpError(422, 'BATCH_BRANCH_MISMATCH');
    const branchId = shipments[0].branchId;
    if (input.branchId && input.branchId !== branchId) throw new HttpError(422, 'BATCH_BRANCH_MISMATCH');
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) throw new HttpError(403, 'BRANCH_FORBIDDEN');
    const notReady = shipments.filter((shipment) => shipment.status !== 'EN_BODEGA_JINOTEGA');
    if (notReady.length > 0) throw new HttpError(422, 'SHIPMENT_NOT_READY');

    for (const shipment of shipments) {
      if (
        shipment.paymentMode === 'COD' &&
        (toDecimal(shipment.paidBaseNio).lt(shipment.totalBaseNio) ||
          toDecimal(shipment.codCollectedNio).lt(shipment.codAmountNio))
      ) {
        throw new HttpError(422, 'COD_NOT_COLLECTED');
      }
    }

    const now = new Date();
    const monthStamp = nicaraguaToday().slice(0, 7).replace('-', '');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-receipt:${monthStamp}`}))::text AS lock`;
    const prefix = `REC-LOTE-${monthStamp}-`;
    const last = await tx.deliveryReceipt.findFirst({
      where: { receiptNumber: { startsWith: prefix } },
      orderBy: { receiptNumber: 'desc' },
      select: { receiptNumber: true },
    });
    const next = last ? Number(last.receiptNumber.slice(prefix.length)) + 1 : 1;
    const receiptNumber = `${prefix}${String(next).padStart(6, '0')}`;

    let totalBase = toDecimal(0);
    let totalPaid = toDecimal(0);
    const codShipments = shipments.filter((shipment) => shipment.paymentMode === 'COD');
    let codCollectedTotal = toDecimal(0);
    for (const shipment of shipments) {
      totalBase = totalBase.plus(shipment.totalBaseNio);
      totalPaid = totalPaid.plus(shipment.paidBaseNio);
    }
    for (const shipment of codShipments) {
      codCollectedTotal = codCollectedTotal.plus(shipment.codCollectedNio);
    }
    const receivedByName = input.receivedByName.trim();
    const snapshot = {
      receiptNumber,
      channel: 'EN_CAJA_MOSTRADOR',
      shipmentIds: uniqueIds,
      trackingCodes: shipments.map((shipment) => shipment.trackingCode),
      shipmentTotalBaseNio: roundHalfUp(totalBase).toFixed(2),
      deliveryFeeNio: '0.00',
      collectedNio: '0.00',
      collectedUsd: '0.00',
      collectedTransferNio: '0.00',
      collectedBaseNio: roundHalfUp(totalPaid).toFixed(2),
      exchangeRate: '1.0000',
      collectionMethod: 'PREPAID_OR_CREDIT',
      receivedByName,
      receivedByDocument: input.receivedByDocument?.trim() || null,
      deliveredAt: now.toISOString(),
      ...(codShipments.length > 0 ? { codCollectedNio: codCollectedTotal.toFixed(2) } : {}),
    };
    const receipt = await tx.deliveryReceipt.create({
      data: {
        receiptNumber,
        publicToken: crypto.randomBytes(24).toString('hex'),
        batchIdempotencyKey: input.idempotencyKey,
        branchId,
        customerId: input.customerId,
        channel: 'EN_CAJA_MOSTRADOR',
        snapshot,
        provisional: false,
        issuedAt: now,
        shipments: { create: uniqueIds.map((shipmentId) => ({ shipmentId })) },
      },
      include: batchReceiptInclude,
    });

    for (const shipment of shipments) {
      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: 'ENTREGADO',
          deliveryChannel: 'EN_CAJA_MOSTRADOR',
          deliveredByUserId: actor.userId,
          receivedByName,
          receivedByDocument: input.receivedByDocument?.trim() || null,
          deliveryNotes: input.deliveryNotes?.trim() || null,
          deliveredAt: now,
          version: { increment: 1 },
        },
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: shipment.id,
          fromStatus: shipment.status,
          toStatus: 'ENTREGADO',
          location: 'Mostrador',
          notes: `Entrega en mostrador. Comprobante ${receiptNumber}`,
          createdById: actor.userId,
        },
      });
      await enqueueMilestoneNotification(tx, shipment.id, 'ENTREGADO', now);
    }
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'BATCH_DELIVERED',
      entityType: 'DeliveryReceipt',
      entityId: receipt.id,
      metadata: { receiptNumber, customerId: input.customerId, branchId, shipmentIds: uniqueIds },
      ipAddress,
    });
    return { receipt, replayed: false };
  }).then((result) => ({ receipt: serializeBatchReceipt(result.receipt), replayed: result.replayed }));
}
