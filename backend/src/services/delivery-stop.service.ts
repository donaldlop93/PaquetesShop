import crypto from 'node:crypto';
import type { FieldCollectionMethod, PrismaClient, UserRole } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { dateOnlyToUtcDate, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { writeAuditLog } from './audit.service.js';
import { enqueueMilestoneNotification } from './whatsapp.service.js';

export interface CompleteDeliveryStopInput {
  idempotencyKey: string;
  outcome: 'DELIVERED' | 'FAILED_ATTEMPT';
  collectionMethod?: FieldCollectionMethod | null;
  collectedNio?: string | number | null;
  collectedUsd?: string | number | null;
  collectedTransferNio?: string | number | null;
  transferReference?: string | null;
  receivedByName?: string | null;
  failureReason?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  proofPhotoUrl?: string | null;
  signatureUrl?: string | null;
  clientRecordedAt?: string | null;
  isOfflineSync?: boolean;
}

function parseMoney(value: string | number | null | undefined, field: string): ReturnType<typeof toDecimal> {
  if (value === null || value === undefined || value === '') return toDecimal(0);
  try {
    const amount = roundHalfUp(toDecimal(value), 2);
    if (!amount.isFinite() || amount.lt(0) || amount.gt('999999999999.99')) throw new Error('range');
    return amount;
  } catch {
    throw new HttpError(422, `INVALID_${field}`);
  }
}

function parseOptionalDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'VALIDATION_ERROR');
  return date;
}

function validPhoto(value: string | null | undefined): boolean {
  const photo = value?.trim() ?? '';
  return /^\/api\/v1\/uploads\/[A-Za-z0-9._-]+$/.test(photo) || /^https?:\/\/[^\s]+$/.test(photo);
}

export async function completeDeliveryStop(
  prisma: PrismaClient,
  stopId: string,
  input: CompleteDeliveryStopInput,
  actor: { userId: string; role: UserRole; employeeId?: string | null; ipAddress?: string | null },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-stop:${stopId}`}))::text AS lock`;
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "DeliveryStop" WHERE "id" = ${stopId} FOR UPDATE`;
    if (!locked.length) throw new HttpError(404, 'DELIVERY_STOP_NOT_FOUND');
    const stop = await tx.deliveryStop.findUniqueOrThrow({
      where: { id: stopId },
      include: { deliveryRun: { include: { courier: true } }, shipment: true },
    });
    const run = stop.deliveryRun;
    if (actor.role === 'REPARTIDOR') {
      const owns = run.courier.userId === actor.userId || (actor.employeeId && run.courierId === actor.employeeId);
      if (!owns) throw new HttpError(403, 'DELIVERY_STOP_FORBIDDEN');
    } else if (actor.role !== 'ADMIN') {
      throw new HttpError(403, 'ROLE_FORBIDDEN');
    }
    const isOffline = input.isOfflineSync === true;
    if (stop.outcome !== 'PENDING') {
      if (stop.completionIdempotencyKey === input.idempotencyKey) return { runId: run.id, stopId: stop.id, replayed: true, conflict: false };
      if (run.status === 'SETTLED') throw new HttpError(409, 'DELIVERY_RUN_SETTLED');
      if (!isOffline) throw new HttpError(409, 'STOP_ALREADY_COMPLETED');
      await tx.deliveryStop.update({
        where: { id: stop.id },
        data: { syncConflict: true, syncError: 'SYNC_CONFLICT' },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'DELIVERY_SYNC_CONFLICT',
        entityType: 'DeliveryStop',
        entityId: stop.id,
        metadata: {
          runCode: run.runCode,
          shipmentId: stop.shipmentId,
          alreadyOutcome: stop.outcome,
          isOfflineSync: true,
        },
        ipAddress: actor.ipAddress,
      });
      return { runId: run.id, stopId: stop.id, replayed: false, conflict: true };
    }
    if (run.status === 'SETTLED') throw new HttpError(409, 'DELIVERY_RUN_SETTLED');

    const lat = input.latitude ?? null;
    const lng = input.longitude ?? null;
    if ((lat === null) !== (lng === null)) throw new HttpError(400, 'VALIDATION_ERROR');
    if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) throw new HttpError(400, 'VALIDATION_ERROR');
    if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) throw new HttpError(400, 'VALIDATION_ERROR');
    const clientRecordedAt = parseOptionalDate(input.clientRecordedAt);

    if (input.outcome === 'FAILED_ATTEMPT') {
      const reason = input.failureReason?.trim() ?? '';
      if (reason.length < 5 || reason.length > 300) throw new HttpError(400, 'VALIDATION_ERROR');
      if (input.proofPhotoUrl && !validPhoto(input.proofPhotoUrl)) throw new HttpError(400, 'VALIDATION_ERROR');
      if (stop.shipment.status !== 'EN_RUTA_ENTREGA') {
        await tx.deliveryStop.update({
          where: { id: stop.id },
          data: {
            failureReason: reason,
            latitude: lat !== null ? String(lat) : null,
            longitude: lng !== null ? String(lng) : null,
            clientRecordedAt,
            isOfflineSync: isOffline,
            syncConflict: true,
            syncError: 'SYNC_CONFLICT',
          },
        });
        return { runId: run.id, stopId: stop.id, replayed: false, conflict: true };
      }
      await tx.deliveryStop.update({
        where: { id: stop.id },
        data: {
          outcome: 'FAILED_ATTEMPT',
          failureReason: reason,
          latitude: lat !== null ? String(lat) : null,
          longitude: lng !== null ? String(lng) : null,
          proofPhotoUrl: input.proofPhotoUrl?.trim() || null,
          signatureUrl: input.signatureUrl?.trim() || null,
          clientRecordedAt,
          isOfflineSync: isOffline,
          syncConflict: false,
          syncError: null,
          completionIdempotencyKey: input.idempotencyKey,
          completedAt: new Date(),
        },
      });
      await tx.shipment.update({
        where: { id: stop.shipmentId },
        data: { status: 'EN_BODEGA_JINOTEGA', deliveryAttemptCount: { increment: 1 }, version: { increment: 1 } },
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: stop.shipmentId,
          fromStatus: 'EN_RUTA_ENTREGA',
          toStatus: 'EN_BODEGA_JINOTEGA',
          location: `Ruta ${run.runCode}`,
          notes: `Intento fallido: ${reason}`,
          createdById: actor.userId,
        },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'DELIVERY_STOP_FAILED',
        entityType: 'DeliveryStop',
        entityId: stop.id,
        metadata: { runCode: run.runCode, shipmentId: stop.shipmentId, reason, isOfflineSync: isOffline },
        ipAddress: actor.ipAddress,
      });
      return { runId: run.id, stopId: stop.id, replayed: false, conflict: false };
    }

    const method = input.collectionMethod;
    if (!method) throw new HttpError(400, 'VALIDATION_ERROR');
    if (isOffline && method === 'TRANSFER_NIO') throw new HttpError(422, 'OFFLINE_METHOD_FORBIDDEN');
    const receivedByName = input.receivedByName?.trim() ?? '';
    if (receivedByName.length < 2 || receivedByName.length > 120) throw new HttpError(400, 'VALIDATION_ERROR');
    if (lat === null || lng === null || !validPhoto(input.proofPhotoUrl)) throw new HttpError(400, 'VALIDATION_ERROR');
    if (input.signatureUrl && input.signatureUrl.trim().length > 300) throw new HttpError(400, 'VALIDATION_ERROR');

    const collectedNio = parseMoney(input.collectedNio, 'COLLECTED_NIO');
    const collectedUsd = parseMoney(input.collectedUsd, 'COLLECTED_USD');
    const collectedTransfer = parseMoney(input.collectedTransferNio, 'COLLECTED_TRANSFER');
    if (method === 'CASH_NIO' && (collectedNio.lte(0) || collectedUsd.gt(0) || collectedTransfer.gt(0))) throw new HttpError(422, 'INVALID_COLLECTION_AMOUNTS');
    if (method === 'CASH_USD' && (collectedUsd.lte(0) || collectedNio.gt(0) || collectedTransfer.gt(0))) throw new HttpError(422, 'INVALID_COLLECTION_AMOUNTS');
    if (method === 'TRANSFER_NIO' && (collectedTransfer.lte(0) || collectedNio.gt(0) || collectedUsd.gt(0))) throw new HttpError(422, 'INVALID_COLLECTION_AMOUNTS');
    if (method === 'PREPAID_OR_CREDIT' && (collectedNio.gt(0) || collectedUsd.gt(0) || collectedTransfer.gt(0))) throw new HttpError(422, 'INVALID_COLLECTION_AMOUNTS');
    const transferReference = input.transferReference?.trim() ?? '';
    if (method === 'TRANSFER_NIO' && (transferReference.length < 3 || transferReference.length > 100)) throw new HttpError(400, 'VALIDATION_ERROR');

    if (stop.shipment.status !== 'EN_RUTA_ENTREGA') {
      await tx.deliveryStop.update({
        where: { id: stop.id },
        data: {
          collectionMethod: method,
          collectedNio: collectedNio.toFixed(2),
          collectedUsd: collectedUsd.toFixed(2),
          collectedTransferNio: collectedTransfer.toFixed(2),
          transferReference: method === 'TRANSFER_NIO' ? transferReference : null,
          receivedByName,
          latitude: String(lat),
          longitude: String(lng),
          proofPhotoUrl: input.proofPhotoUrl?.trim() ?? null,
          signatureUrl: input.signatureUrl?.trim() || null,
          clientRecordedAt,
          isOfflineSync: isOffline,
          syncConflict: true,
          syncError: 'SYNC_CONFLICT',
        },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'DELIVERY_SYNC_CONFLICT',
        entityType: 'DeliveryStop',
        entityId: stop.id,
        metadata: { runCode: run.runCode, shipmentId: stop.shipmentId, shipmentStatus: stop.shipment.status },
        ipAddress: actor.ipAddress,
      });
      return { runId: run.id, stopId: stop.id, replayed: false, conflict: true };
    }

    let usdRate = toDecimal(0);
    if (collectedUsd.gt(0)) {
      const rateRow = await tx.exchangeRate.findFirst({ where: { rateDate: { lte: dateOnlyToUtcDate(nicaraguaToday()) } }, orderBy: { rateDate: 'desc' } });
      if (!rateRow) throw new HttpError(404, 'EXCHANGE_RATE_NOT_FOUND');
      usdRate = toDecimal(rateRow.officialRate);
    }
    const collectedBase = roundHalfUp(collectedNio.plus(roundHalfUp(collectedUsd.times(usdRate), 2)).plus(collectedTransfer), 2);
    const now = new Date();

    const isCod = stop.shipment.paymentMode === 'COD';
    let freightOutstanding = toDecimal(0);
    let codOutstanding = toDecimal(0);
    if (isCod) {
      if (method === 'PREPAID_OR_CREDIT' || toDecimal(stop.shipment.codAmountNio).lte(0)) {
        throw new HttpError(422, 'COD_COLLECTION_MISMATCH');
      }
      freightOutstanding = roundHalfUp(toDecimal(stop.shipment.totalBaseNio).minus(stop.shipment.paidBaseNio));
      codOutstanding = roundHalfUp(toDecimal(stop.shipment.codAmountNio).minus(stop.shipment.codCollectedNio));
      const expectedCollected = roundHalfUp(freightOutstanding.plus(codOutstanding).plus(stop.deliveryFeeNio));
      if (!collectedBase.eq(expectedCollected)) {
        throw new HttpError(422, 'COD_COLLECTION_MISMATCH');
      }
    }

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-receipt:${nicaraguaToday().slice(0, 7).replace('-', '')}`}))::text AS lock`;
    const monthStamp = nicaraguaToday().slice(0, 7).replace('-', '');
    const receiptPrefix = `REC-RUTA-${monthStamp}-`;
    const lastReceipt = await tx.deliveryReceipt.findFirst({ where: { receiptNumber: { startsWith: receiptPrefix } }, orderBy: { receiptNumber: 'desc' }, select: { receiptNumber: true } });
    const nextNumber = lastReceipt ? Number(lastReceipt.receiptNumber.slice(receiptPrefix.length)) + 1 : 1;
    const receiptNumber = `${receiptPrefix}${String(nextNumber).padStart(6, '0')}`;
    const publicToken = crypto.randomBytes(24).toString('hex');
    const snapshot = {
      receiptNumber,
      channel: 'MOTOMANDADO',
      runCode: run.runCode,
      stopId: stop.id,
      trackingCode: stop.shipment.trackingCode,
      customerId: stop.shipment.customerId,
      shipmentTotalBaseNio: stop.shipment.totalBaseNio.toFixed(2),
      deliveryFeeNio: stop.deliveryFeeNio.toFixed(2),
      collectedNio: collectedNio.toFixed(2),
      collectedUsd: collectedUsd.toFixed(2),
      collectedTransferNio: collectedTransfer.toFixed(2),
      collectedBaseNio: collectedBase.toFixed(2),
      exchangeRate: usdRate.toFixed(4),
      collectionMethod: method,
      receivedByName,
      deliveredAt: (clientRecordedAt ?? now).toISOString(),
      isOfflineSync: isOffline,
      ...(isCod
        ? {
            codAmountNio: stop.shipment.codAmountNio.toFixed(2),
            codCollectedNio: codOutstanding.toFixed(2),
          }
        : {}),
    };
    const receipt = await tx.deliveryReceipt.create({
      data: {
        receiptNumber,
        publicToken,
        branchId: run.branchId,
        customerId: stop.shipment.customerId,
        channel: 'MOTOMANDADO',
        snapshot,
        provisional: false,
        issuedAt: now,
        shipments: { create: { shipmentId: stop.shipmentId } },
      },
    });
    await tx.deliveryStop.update({
      where: { id: stop.id },
      data: {
        outcome: 'DELIVERED',
        collectionMethod: method,
        collectedNio: collectedNio.toFixed(2),
        collectedUsd: collectedUsd.toFixed(2),
        collectedTransferNio: collectedTransfer.toFixed(2),
        transferReference: method === 'TRANSFER_NIO' ? transferReference : null,
        receivedByName,
        latitude: String(lat),
        longitude: String(lng),
        proofPhotoUrl: input.proofPhotoUrl?.trim() ?? null,
        signatureUrl: input.signatureUrl?.trim() || null,
        clientRecordedAt,
        isOfflineSync: isOffline,
        syncConflict: false,
        syncError: null,
        completionIdempotencyKey: input.idempotencyKey,
        deliveryReceiptId: receipt.id,
        completedAt: now,
        ...(isCod ? { codCollectedNio: codOutstanding.toFixed(2) } : {}),
      },
    });
    await tx.shipment.update({
      where: { id: stop.shipmentId },
      data: {
        status: 'ENTREGADO',
        deliveryChannel: 'MOTOMANDADO',
        deliveredByUserId: actor.userId,
        receivedByName,
        deliveryLat: String(lat),
        deliveryLng: String(lng),
        proofPhotoUrl: input.proofPhotoUrl?.trim() ?? null,
        deliveredAt: clientRecordedAt ?? now,
        paidBaseNio: { increment: (isCod ? freightOutstanding : collectedBase).toFixed(2) },
        version: { increment: 1 },
        ...(isCod ? { codCollectedNio: { increment: codOutstanding.toFixed(2) } } : {}),
      },
    });
    await tx.shipmentEvent.create({
      data: {
        shipmentId: stop.shipmentId,
        fromStatus: 'EN_RUTA_ENTREGA',
        toStatus: 'ENTREGADO',
        location: `Ruta ${run.runCode}`,
        notes: `Entregado en campo. Comprobante ${receiptNumber}`,
        createdById: actor.userId,
      },
    });
    await enqueueMilestoneNotification(tx, stop.shipmentId, 'ENTREGADO', now);
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'DELIVERY_STOP_COMPLETED',
      entityType: 'DeliveryStop',
      entityId: stop.id,
      metadata: { runCode: run.runCode, shipmentId: stop.shipmentId, receiptNumber, collectionMethod: method, isOfflineSync: isOffline },
      ipAddress: actor.ipAddress,
    });
    return { runId: run.id, stopId: stop.id, replayed: false, conflict: false };
  });
}
