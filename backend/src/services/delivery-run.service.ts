import crypto from 'node:crypto';
import type { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { postJournalEntryInTransaction, type JournalLineInput } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { enqueueMilestoneNotification } from './whatsapp.service.js';
import { resolveActiveZone } from './delivery-zone.service.js';
import { dateOnlyToUtcDate, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export const deliveryRunInclude = {
  branch: { select: { id: true, code: true, name: true } },
  courier: { include: { user: { select: { id: true, fullName: true } } } },
  stops: {
    orderBy: { sequence: 'asc' as const },
    include: {
      deliveryZone: { select: { id: true, name: true, feeNio: true } },
      deliveryReceipt: { select: { id: true, receiptNumber: true, provisional: true, issuedAt: true, publicToken: true } },
      shipment: {
        select: {
          id: true,
          trackingCode: true,
          status: true,
          currency: true,
          paymentMode: true,
          totalBaseNio: true,
          paidBaseNio: true,
          codAmountNio: true,
          codCollectedNio: true,
          deliveryFeeNio: true,
          deliveryAttemptCount: true,
          deliveryAddress: true,
          customer: { select: { id: true, code: true, fullName: true, phone: true, address: true } },
          warehouseReceipt: { select: { number: true } },
        },
      },
    },
  },
} satisfies Prisma.DeliveryRunInclude;

export type DeliveryRunDetail = Prisma.DeliveryRunGetPayload<{ include: typeof deliveryRunInclude }>;
export type DeliveryStopDetail = DeliveryRunDetail['stops'][number];

export function serializeDeliveryStop(stop: DeliveryStopDetail) {
  return {
    id: stop.id,
    sequence: stop.sequence,
    shipmentId: stop.shipmentId,
    trackingCode: stop.shipment.trackingCode,
    outcome: stop.outcome,
    collectionMethod: stop.collectionMethod,
    collectedNio: stop.collectedNio.toFixed(2),
    collectedUsd: stop.collectedUsd.toFixed(2),
    collectedTransferNio: stop.collectedTransferNio.toFixed(2),
    transferReference: stop.transferReference,
    settledInCashSession: stop.settledInCashSession,
    receivedByName: stop.receivedByName,
    failureReason: stop.failureReason,
    latitude: stop.latitude !== null ? stop.latitude.toFixed(7) : null,
    longitude: stop.longitude !== null ? stop.longitude.toFixed(7) : null,
    proofPhotoUrl: stop.proofPhotoUrl,
    signatureUrl: stop.signatureUrl,
    clientRecordedAt: stop.clientRecordedAt?.toISOString() ?? null,
    isOfflineSync: stop.isOfflineSync,
    syncConflict: stop.syncConflict,
    syncError: stop.syncError,
    completedAt: stop.completedAt?.toISOString() ?? null,
    deliveryZone: stop.deliveryZone ? { id: stop.deliveryZone.id, name: stop.deliveryZone.name, feeNio: stop.deliveryZone.feeNio.toFixed(2) } : null,
    deliveryZoneId: stop.deliveryZoneId,
    deliveryFeeNio: stop.deliveryFeeNio.toFixed(2),
    deliveryReceipt: stop.deliveryReceipt
      ? {
          id: stop.deliveryReceipt.id,
          receiptNumber: stop.deliveryReceipt.receiptNumber,
          provisional: stop.deliveryReceipt.provisional,
          issuedAt: stop.deliveryReceipt.issuedAt.toISOString(),
        }
      : null,
    shipment: {
      id: stop.shipment.id,
      trackingCode: stop.shipment.trackingCode,
      status: stop.shipment.status,
      currency: stop.shipment.currency,
      paymentMode: stop.shipment.paymentMode,
      totalBaseNio: stop.shipment.totalBaseNio.toFixed(2),
      paidBaseNio: stop.shipment.paidBaseNio.toFixed(2),
      codAmountNio: stop.shipment.codAmountNio.toFixed(2),
      codCollectedNio: stop.shipment.codCollectedNio.toFixed(2),
      deliveryFeeNio: stop.shipment.deliveryFeeNio.toFixed(2),
      deliveryAttemptCount: stop.shipment.deliveryAttemptCount,
      deliveryAddress: stop.shipment.deliveryAddress,
      warehouseReceiptNumber: stop.shipment.warehouseReceipt?.number ?? null,
      customer: stop.shipment.customer
        ? { id: stop.shipment.customer.id, code: stop.shipment.customer.code, fullName: stop.shipment.customer.fullName, phone: stop.shipment.customer.phone, address: stop.shipment.customer.address }
        : null,
    },
  };
}

export function serializeDeliveryRun(run: DeliveryRunDetail) {
  return {
    id: run.id,
    runCode: run.runCode,
    branchId: run.branchId,
    branch: run.branch,
    courier: { id: run.courier.id, userId: run.courier.userId, fullName: run.courier.user.fullName, vehiclePlate: run.courier.vehiclePlate },
    vehiclePlate: run.vehiclePlate,
    status: run.status,
    collectionMethod: run.collectionMethod,
    collectedCashNio: run.collectedCashNio.toFixed(2),
    collectedCashUsd: run.collectedCashUsd.toFixed(2),
    collectedTransferNio: run.collectedTransferNio.toFixed(2),
    transferReference: run.transferReference,
    expectedCashNio: run.expectedCashNio.toFixed(2),
    courierFeeNio: run.courierFeeNio.toFixed(2),
    journalEntryId: run.journalEntryId,
    settledInCashSession: run.settledInCashSession,
    settledCashSessionId: run.settledCashSessionId,
    startedAt: run.startedAt.toISOString(),
    settledAt: run.settledAt?.toISOString() ?? null,
    stops: run.stops.map(serializeDeliveryStop),
  };
}

export async function listCouriers(prisma: PrismaClient, branchId: string) {
  const employees = await prisma.employeeProfile.findMany({
    where: { branchId, isCourier: true, user: { isActive: true } },
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { user: { fullName: 'asc' } },
  });
  return employees.map((employee) => ({
    id: employee.id,
    userId: employee.userId,
    fullName: employee.user.fullName,
    vehiclePlate: employee.vehiclePlate,
  }));
}

export interface CreateDeliveryRunInput {
  branchId: string;
  courierId: string;
  vehiclePlate?: string | null;
  stops: Array<{ shipmentId: string; deliveryZoneId?: string | null }>;
}

function runDateStamp(): string {
  return nicaraguaToday().replace(/-/g, '');
}

export async function createDeliveryRun(
  prisma: PrismaClient,
  input: CreateDeliveryRunInput,
  actor: { userId: string; ipAddress?: string | null },
) {
  if (!input.stops.length || input.stops.length > 50) throw new HttpError(400, 'VALIDATION_ERROR');
  const shipmentIds = input.stops.map((stop) => stop.shipmentId);
  if (new Set(shipmentIds).size !== shipmentIds.length) throw new HttpError(400, 'VALIDATION_ERROR');

  return prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new HttpError(404, 'BRANCH_NOT_FOUND');
    const courier = await tx.employeeProfile.findUnique({ where: { id: input.courierId }, include: { user: true } });
    if (!courier || !courier.isCourier || !courier.user.isActive) throw new HttpError(422, 'COURIER_INVALID');
    if (courier.branchId !== input.branchId) throw new HttpError(422, 'COURIER_BRANCH_MISMATCH');

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-run:${input.branchId}`}))::text AS lock`;
    const stamp = runDateStamp();
    const prefix = `RUTA-${stamp}-`;
    let runCode = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const last = await tx.deliveryRun.findFirst({ where: { runCode: { startsWith: prefix } }, orderBy: { runCode: 'desc' }, select: { runCode: true } });
      const next = last ? Number(last.runCode.slice(prefix.length)) + 1 : 1;
      const candidate = `${prefix}${String(next).padStart(4, '0')}`;
      const exists = await tx.deliveryRun.findUnique({ where: { runCode: candidate }, select: { id: true } });
      if (!exists) {
        runCode = candidate;
        break;
      }
    }
    if (!runCode) throw new HttpError(409, 'RUN_CODE_EXHAUSTED');

    const run = await tx.deliveryRun.create({
      data: { runCode, branchId: input.branchId, courierId: input.courierId, vehiclePlate: input.vehiclePlate?.trim() || courier.vehiclePlate || null },
    });

    for (const [index, stopInput] of input.stops.entries()) {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Shipment" WHERE "id" = ${stopInput.shipmentId} FOR UPDATE`;
      if (!locked.length) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');
      const shipment = await tx.shipment.findUniqueOrThrow({ where: { id: stopInput.shipmentId } });
      if (shipment.branchId !== input.branchId) throw new HttpError(422, 'SHIPMENT_BRANCH_MISMATCH');
      if (!shipment.customerId) throw new HttpError(422, 'SHIPMENT_CUSTOMER_REQUIRED');
      if (shipment.status !== 'EN_BODEGA_JINOTEGA') throw new HttpError(422, 'SHIPMENT_NOT_READY');
      const existingActiveStop = await tx.deliveryStop.findFirst({
        where: { shipmentId: shipment.id, deliveryRun: { status: 'IN_PROGRESS' } },
        select: { id: true },
      });
      if (existingActiveStop) throw new HttpError(409, 'SHIPMENT_ALREADY_IN_RUN');

      const zone = stopInput.deliveryZoneId
        ? await resolveActiveZone(tx, stopInput.deliveryZoneId, input.branchId)
        : shipment.deliveryZoneId
          ? await tx.deliveryZone.findUnique({ where: { id: shipment.deliveryZoneId } })
          : null;
      if (zone && !zone.active) throw new HttpError(422, 'DELIVERY_ZONE_INACTIVE');
      const feeNio = zone ? zone.feeNio.toFixed(2) : shipment.deliveryFeeNio.toFixed(2);
      if (shipment.deliveryAttemptCount >= 2 && toDecimal(feeNio).lte(0)) {
        throw new HttpError(422, 'NEW_DELIVERY_FEE_REQUIRED');
      }

      await tx.deliveryStop.create({
        data: {
          idempotencyKey: crypto.randomUUID(),
          deliveryRunId: run.id,
          shipmentId: shipment.id,
          sequence: index + 1,
          deliveryZoneId: zone?.id ?? shipment.deliveryZoneId ?? null,
          deliveryFeeNio: feeNio,
        },
      });
      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: 'EN_RUTA_ENTREGA',
          deliveryZoneId: zone?.id ?? shipment.deliveryZoneId ?? null,
          deliveryFeeNio: feeNio,
          version: { increment: 1 },
        },
      });
      await tx.shipmentEvent.create({
        data: {
          shipmentId: shipment.id,
          fromStatus: shipment.status,
          toStatus: 'EN_RUTA_ENTREGA',
          location: `Ruta ${runCode}`,
          notes: `Asignado a ${courier.user.fullName}`,
          createdById: actor.userId,
        },
      });
      await enqueueMilestoneNotification(tx, shipment.id, 'EN_RUTA_ENTREGA');
    }

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'DELIVERY_RUN_CREATED',
      entityType: 'DeliveryRun',
      entityId: run.id,
      metadata: { runCode, branchId: input.branchId, courierId: input.courierId, shipmentIds },
      ipAddress: actor.ipAddress,
    });
    return tx.deliveryRun.findUniqueOrThrow({ where: { id: run.id }, include: deliveryRunInclude });
  });
}

export async function listDeliveryRuns(
  prisma: PrismaClient,
  input: { branchId?: string; status?: 'IN_PROGRESS' | 'SETTLED'; courierUserId?: string; allowedBranchIds?: string[] },
) {
  if (input.branchId && input.allowedBranchIds && !input.allowedBranchIds.includes(input.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const where: Prisma.DeliveryRunWhereInput = {
    ...(input.branchId ? { branchId: input.branchId } : input.allowedBranchIds ? { branchId: { in: input.allowedBranchIds } } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.courierUserId ? { courier: { userId: input.courierUserId } } : {}),
  };
  return prisma.deliveryRun.findMany({ where, include: deliveryRunInclude, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: 100 });
}

export async function getDeliveryRun(prisma: PrismaClient, id: string) {
  const run = await prisma.deliveryRun.findUnique({ where: { id }, include: deliveryRunInclude });
  if (!run) throw new HttpError(404, 'DELIVERY_RUN_NOT_FOUND');
  return run;
}

export interface SettleDeliveryRunInput {
  cashSessionId: string;
  courierFeeNio?: string | number;
}

export async function settleDeliveryRun(
  prisma: PrismaClient,
  runId: string,
  input: SettleDeliveryRunInput,
  actor: { userId: string; role: UserRole; ipAddress?: string | null },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`delivery-run:${runId}`}))::text AS lock`;
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "DeliveryRun" WHERE "id" = ${runId} FOR UPDATE`;
    if (!locked.length) throw new HttpError(404, 'DELIVERY_RUN_NOT_FOUND');
    const existing = await tx.deliveryRun.findUniqueOrThrow({
      where: { id: runId },
      include: {
        stops: {
          include: {
            shipment: {
              select: {
                id: true,
                paymentMode: true,
                totalBaseNio: true,
                paidBaseNio: true,
                currency: true,
                taxOriginal: true,
                exchangeRateUsed: true,
              },
            },
          },
        },
      },
    });
    if (existing.status === 'SETTLED') {
      return { run: await tx.deliveryRun.findUniqueOrThrow({ where: { id: runId }, include: deliveryRunInclude }), replayed: true };
    }
    if (existing.stops.some((stop) => stop.outcome === 'PENDING')) throw new HttpError(409, 'ROUTE_HAS_PENDING_STOPS');
    if (existing.stops.some((stop) => stop.syncConflict)) throw new HttpError(409, 'ROUTE_HAS_SYNC_CONFLICTS');

    const session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
    if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
    if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
    if (session.branchId !== existing.branchId) throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
    if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');

    let courierFee = toDecimal(0);
    if (input.courierFeeNio !== undefined) {
      try {
        courierFee = roundHalfUp(toDecimal(input.courierFeeNio), 2);
        if (!courierFee.isFinite() || courierFee.lt(0)) throw new Error('range');
      } catch {
        throw new HttpError(422, 'INVALID_COURIER_FEE');
      }
    }

    const delivered = existing.stops.filter((stop) => stop.outcome === 'DELIVERED');
    const cashNio = delivered.reduce((sum, stop) => sum.plus(stop.collectedNio), toDecimal(0));
    const cashUsd = delivered.reduce((sum, stop) => sum.plus(stop.collectedUsd), toDecimal(0));
    const transferNio = delivered.reduce((sum, stop) => sum.plus(stop.collectedTransferNio), toDecimal(0));
    let usdRate = toDecimal(0);
    if (cashUsd.gt(0)) {
      const rateRow = await tx.exchangeRate.findFirst({ where: { rateDate: { lte: dateOnlyToUtcDate(nicaraguaToday()) } }, orderBy: { rateDate: 'desc' } });
      if (!rateRow) throw new HttpError(404, 'EXCHANGE_RATE_NOT_FOUND');
      usdRate = toDecimal(rateRow.officialRate);
    }
    const cashUsdBase = roundHalfUp(cashUsd.times(usdRate), 2);

    let nonCodCollectedNio = toDecimal(0);
    let nonCodCollectedUsd = toDecimal(0);
    let nonCodCollectedTransferNio = toDecimal(0);
    let nonCodDeliveryFees = toDecimal(0);
    let codDeliveryFees = toDecimal(0);
    let codLiability = toDecimal(0);
    let codTax = toDecimal(0);
    let codFreightNet = toDecimal(0);
    let hasCod = false;

    for (const stop of delivered) {
      const shipment = stop.shipment;
      if (shipment.paymentMode === 'COD') {
        hasCod = true;
        const stopBase = roundHalfUp(
          toDecimal(stop.collectedNio)
            .plus(roundHalfUp(toDecimal(stop.collectedUsd).times(usdRate), 2))
            .plus(toDecimal(stop.collectedTransferNio)),
          2,
        );
        const freightCollected = roundHalfUp(stopBase.minus(stop.codCollectedNio).minus(stop.deliveryFeeNio), 2);
        const taxNio =
          shipment.currency === 'USD'
            ? roundHalfUp(toDecimal(shipment.taxOriginal).mul(shipment.exchangeRateUsed), 2)
            : roundHalfUp(toDecimal(shipment.taxOriginal), 2);
        const totalBase = toDecimal(shipment.totalBaseNio);
        const paidAfter = toDecimal(shipment.paidBaseNio);
        const paidBeforeRaw = paidAfter.minus(freightCollected);
        const paidBefore = paidBeforeRaw.gt(0) ? paidBeforeRaw : toDecimal(0);
        const taxPortion = totalBase.gt(0)
          ? roundHalfUp(taxNio.mul(paidAfter).div(totalBase), 2).minus(
              roundHalfUp(taxNio.mul(paidBefore).div(totalBase), 2),
            )
          : toDecimal(0);
        codLiability = codLiability.plus(stop.codCollectedNio);
        codTax = codTax.plus(taxPortion);
        codFreightNet = codFreightNet.plus(roundHalfUp(freightCollected.minus(taxPortion), 2));
        codDeliveryFees = codDeliveryFees.plus(stop.deliveryFeeNio);
      } else {
        nonCodCollectedNio = nonCodCollectedNio.plus(stop.collectedNio);
        nonCodCollectedUsd = nonCodCollectedUsd.plus(stop.collectedUsd);
        nonCodCollectedTransferNio = nonCodCollectedTransferNio.plus(stop.collectedTransferNio);
        nonCodDeliveryFees = nonCodDeliveryFees.plus(stop.deliveryFeeNio);
      }
    }
    const nonCodCollectedBase = roundHalfUp(
      nonCodCollectedNio
        .plus(roundHalfUp(nonCodCollectedUsd.times(usdRate), 2))
        .plus(nonCodCollectedTransferNio),
      2,
    );

    const lines: JournalLineInput[] = [];
    if (cashNio.gt(0)) lines.push({ accountCode: '1101.01', debitBase: cashNio.toFixed(2), memo: 'Efectivo NIO recibido de ruta' });
    if (cashUsdBase.gt(0)) lines.push({ accountCode: '1101.02', debitBase: cashUsdBase.toFixed(2), currency: 'USD', amountOriginal: cashUsd.toFixed(2), exchangeRate: usdRate.toFixed(4), memo: 'Efectivo USD recibido de ruta' });
    if (transferNio.gt(0)) lines.push({ accountCode: '1102.01', debitBase: transferNio.toFixed(2), memo: 'Transferencias cobradas en ruta' });
    if (nonCodCollectedBase.gt(0)) lines.push({ accountCode: '1103.01', creditBase: nonCodCollectedBase.toFixed(2), memo: 'Aplicación de cobros en ruta' });
    if (hasCod) {
      if (codLiability.gt(0)) lines.push({ accountCode: '2103.01', creditBase: codLiability.toFixed(2), memo: 'Mercadería COD recaudada por liquidar' });
      if (codFreightNet.gt(0)) lines.push({ accountCode: '4101.02', creditBase: codFreightNet.toFixed(2), memo: 'Ingreso por flete COD en ruta' });
      if (codTax.gt(0)) lines.push({ accountCode: '2102.01', creditBase: codTax.toFixed(2), memo: 'IVA débito fiscal COD en ruta' });
    }
    const deliveryFeeTotal = nonCodDeliveryFees.plus(codDeliveryFees);
    if (nonCodDeliveryFees.gt(0)) lines.push({ accountCode: '1103.01', debitBase: nonCodDeliveryFees.toFixed(2), memo: 'Tarifas de entrega a domicilio' });
    if (deliveryFeeTotal.gt(0)) lines.push({ accountCode: '4101.01', creditBase: deliveryFeeTotal.toFixed(2), memo: 'Ingreso por entrega a domicilio' });
    if (courierFee.gt(0)) {
      lines.push({ accountCode: '5201.06', debitBase: courierFee.toFixed(2), memo: 'Comisión de motomandado' });
      lines.push({ accountCode: '1101.01', creditBase: courierFee.toFixed(2), memo: 'Pago de comisión desde caja' });
    }
    let journalEntryId: string | null = null;
    if (lines.length >= 2) {
      const entry = await postJournalEntryInTransaction(tx, {
        branchId: existing.branchId,
        entryDate: nicaraguaToday(),
        sourceModule: 'COURIER_SETTLEMENT',
        sourceId: existing.id,
        description: `Liquidación de ruta ${existing.runCode}`,
        createdById: actor.userId,
        lines,
      });
      journalEntryId = entry.id;
    }
    const transferReferences = delivered.map((stop) => stop.transferReference).filter((value): value is string => Boolean(value));
    const collectionMethod = cashNio.gt(0) ? 'CASH_NIO' : cashUsd.gt(0) ? 'CASH_USD' : transferNio.gt(0) ? 'TRANSFER_NIO' : 'PREPAID_OR_CREDIT';
    await tx.deliveryRun.update({
      where: { id: runId },
      data: {
        status: 'SETTLED',
        collectionMethod,
        collectedCashNio: cashNio.toFixed(2),
        collectedCashUsd: cashUsd.toFixed(2),
        collectedTransferNio: transferNio.toFixed(2),
        transferReference: transferReferences.length ? transferReferences.join(', ').slice(0, 300) : null,
        expectedCashNio: cashNio.toFixed(2),
        courierFeeNio: courierFee.toFixed(2),
        settledInCashSession: true,
        settledCashSessionId: session.id,
        journalEntryId,
        settledAt: new Date(),
      },
    });
    await tx.deliveryStop.updateMany({ where: { deliveryRunId: runId, outcome: 'DELIVERED' }, data: { settledInCashSession: true } });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'DELIVERY_RUN_SETTLED',
      entityType: 'DeliveryRun',
      entityId: runId,
      metadata: { runCode: existing.runCode, cashSessionId: session.id, collectedBase: roundHalfUp(cashNio.plus(cashUsdBase).plus(transferNio), 2).toFixed(2), courierFeeNio: courierFee.toFixed(2), journalEntryId },
      ipAddress: actor.ipAddress,
    });
    return { run: await tx.deliveryRun.findUniqueOrThrow({ where: { id: runId }, include: deliveryRunInclude }), replayed: false };
  });
}
