import type { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { assertBranchAccess } from '../middleware/auth.js';
import type { AuthContext } from '../types/express.js';
import { nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction, type JournalLineInput } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';

type DecimalLike = { toFixed: (digits: number) => string };

export interface CreateCodSettlementInput {
  shipmentId: string;
  commissionNio?: string | number;
  paymentAcctCode: '1101.01' | '1102.01';
  cashSessionId?: string | null;
}

export interface ListCodSettlementsQuery {
  branchId?: string;
  customerId?: string;
}

export interface ListPendingCodSettlementsQuery {
  branchId?: string;
}

export interface SerializedCodSettlement {
  id: string;
  shipmentId: string;
  trackingCode: string;
  customerId: string;
  customerName: string;
  branchId: string;
  grossCodNio: string;
  commissionNio: string;
  netPayableNio: string;
  paymentAcctCode: string;
  cashSessionId: string | null;
  journalEntryId: string | null;
  settledById: string;
  settledAt: string;
}

export type CodSettlementRow = {
  id: string;
  shipmentId: string;
  shipment: { trackingCode: string };
  customerId: string;
  customer: { fullName: string };
  branchId: string;
  grossCodNio: DecimalLike;
  commissionNio: DecimalLike;
  netPayableNio: DecimalLike;
  paymentAcctCode: string;
  cashSessionId: string | null;
  journalEntryId: string | null;
  settledById: string;
  settledAt: Date;
};

export interface PendingCodSettlementRow {
  shipmentId: string;
  trackingCode: string;
  customerId: string | null;
  customerName: string | null;
  branchId: string;
  totalBaseNio: string;
  paidBaseNio: string;
  codAmountNio: string;
  codCollectedNio: string;
  deliveredAt: string | null;
}

export function serializeCodSettlement(row: CodSettlementRow): SerializedCodSettlement {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    trackingCode: row.shipment.trackingCode,
    customerId: row.customerId,
    customerName: row.customer.fullName,
    branchId: row.branchId,
    grossCodNio: row.grossCodNio.toFixed(2),
    commissionNio: row.commissionNio.toFixed(2),
    netPayableNio: row.netPayableNio.toFixed(2),
    paymentAcctCode: row.paymentAcctCode,
    cashSessionId: row.cashSessionId,
    journalEntryId: row.journalEntryId,
    settledById: row.settledById,
    settledAt: row.settledAt.toISOString(),
  };
}

const COD_SETTLEMENT_INCLUDE = {
  shipment: { select: { trackingCode: true } },
  customer: { select: { fullName: true } },
} satisfies Prisma.CodSettlementInclude;

function resolveBranchFilter(actor: AuthContext, branchId?: string): string | undefined {
  if (branchId) {
    assertBranchAccess(actor, branchId);
    return branchId;
  }
  if (actor.role === 'ADMIN') return undefined;
  return actor.branchId;
}

export async function createCodSettlement(
  prisma: PrismaClient,
  actor: AuthContext,
  input: CreateCodSettlementInput,
  ipAddress?: string | null,
): Promise<{ settlement: SerializedCodSettlement; replayed: false }> {
  if (input.paymentAcctCode !== '1101.01' && input.paymentAcctCode !== '1102.01') {
    throw new HttpError(422, 'INVALID_PAYMENT_ACCOUNT');
  }
  if (actor.role === 'CAJERO' && input.paymentAcctCode === '1102.01') {
    throw new HttpError(403, 'CAJERO_CASH_ONLY');
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cod-settlement:${input.shipmentId}`}))::text AS lock`;

    const shipment = await tx.shipment.findUnique({
      where: { id: input.shipmentId },
      include: { customer: true },
    });
    if (!shipment) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');
    assertBranchAccess(actor, shipment.branchId);
    if (!(shipment.paymentMode === 'COD' && toDecimal(shipment.codAmountNio).gt(0))) {
      throw new HttpError(422, 'COD_NOT_APPLICABLE');
    }
    if (shipment.status !== 'ENTREGADO') throw new HttpError(422, 'COD_NOT_DELIVERED');
    if (roundHalfUp(shipment.codCollectedNio).lt(roundHalfUp(shipment.codAmountNio))) {
      throw new HttpError(422, 'COD_NOT_COLLECTED');
    }
    if (!shipment.customerId || !shipment.customer) {
      throw new HttpError(422, 'COD_CUSTOMER_REQUIRED');
    }

    const existing = await tx.codSettlement.findUnique({
      where: { shipmentId: input.shipmentId },
      select: { id: true },
    });
    if (existing) throw new HttpError(409, 'COD_ALREADY_SETTLED');

    const gross = roundHalfUp(shipment.codAmountNio);
    let commission = toDecimal(0);
    if (input.commissionNio !== undefined && input.commissionNio !== null) {
      try {
        commission = roundHalfUp(input.commissionNio);
        if (!commission.isFinite() || commission.lt(0)) throw new Error('range');
      } catch {
        throw new HttpError(422, 'INVALID_COD_COMMISSION');
      }
    }
    if (commission.gt(gross)) throw new HttpError(422, 'INVALID_COD_COMMISSION');
    const net = roundHalfUp(gross.minus(commission));

    let session: Awaited<ReturnType<typeof tx.cashRegisterSession.findUnique>> = null;
    if (input.paymentAcctCode === '1101.01') {
      if (!input.cashSessionId) throw new HttpError(422, 'CASH_SESSION_REQUIRED');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${input.cashSessionId}`}))::text AS lock`;
      session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
      if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
      if (session.branchId !== shipment.branchId) throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
      if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) {
        throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');
      }
    } else if (input.cashSessionId) {
      throw new HttpError(422, 'CASH_SESSION_NOT_APPLICABLE');
    }

    const settlement = await tx.codSettlement.create({
      data: {
        shipmentId: shipment.id,
        customerId: shipment.customerId,
        branchId: shipment.branchId,
        grossCodNio: gross.toFixed(2),
        commissionNio: commission.toFixed(2),
        netPayableNio: net.toFixed(2),
        paymentAcctCode: input.paymentAcctCode,
        cashSessionId: session?.id ?? null,
        settledById: actor.userId,
        settledAt: new Date(),
      },
    });

    const lines: JournalLineInput[] = [
      {
        accountCode: '2103.01',
        debitBase: gross.toFixed(2),
        memo: 'Liquidación COD mercadería por liquidar',
      },
    ];
    if (commission.gt(0)) {
      lines.push({
        accountCode: '4101.03',
        creditBase: commission.toFixed(2),
        memo: 'Comisión de recaudo COD',
      });
    }
    if (net.gt(0)) {
      lines.push({
        accountCode: input.paymentAcctCode,
        creditBase: net.toFixed(2),
        memo: 'Pago neto liquidación COD',
      });
    }

    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: nicaraguaToday(),
      branchId: shipment.branchId,
      sourceModule: 'COD_SETTLEMENT',
      sourceId: settlement.id,
      description: `Liquidación COD ${shipment.trackingCode}`,
      createdById: actor.userId,
      lines,
    });

    const updated = await tx.codSettlement.update({
      where: { id: settlement.id },
      data: { journalEntryId: entry.id },
      include: COD_SETTLEMENT_INCLUDE,
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'COD_SETTLEMENT_CREATED',
      entityType: 'CodSettlement',
      entityId: settlement.id,
      metadata: {
        shipmentId: shipment.id,
        customerId: shipment.customerId,
        grossCodNio: gross.toFixed(2),
        commissionNio: commission.toFixed(2),
        netPayableNio: net.toFixed(2),
        paymentAcctCode: input.paymentAcctCode,
        cashSessionId: session?.id ?? null,
        journalEntryId: entry.id,
      },
      ipAddress: ipAddress ?? null,
    });

    return { settlement: serializeCodSettlement(updated), replayed: false };
  });
}

export async function listCodSettlements(
  prisma: PrismaClient,
  actor: AuthContext,
  query: ListCodSettlementsQuery,
) {
  const branchId = resolveBranchFilter(actor, query.branchId);
  const rows = await prisma.codSettlement.findMany({
    where: {
      ...(branchId !== undefined ? { branchId } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
    },
    include: COD_SETTLEMENT_INCLUDE,
    orderBy: [{ settledAt: 'desc' }, { id: 'desc' }],
  });
  return { settlements: rows.map(serializeCodSettlement) };
}

export async function listPendingCodSettlements(
  prisma: PrismaClient,
  actor: AuthContext,
  query: ListPendingCodSettlementsQuery,
) {
  const branchId = resolveBranchFilter(actor, query.branchId);
  const shipments = await prisma.shipment.findMany({
    where: {
      paymentMode: 'COD',
      status: 'ENTREGADO',
      codAmountNio: { gt: '0' },
      codSettlement: { is: null },
      ...(branchId !== undefined ? { branchId } : {}),
    },
    include: { customer: { select: { fullName: true } } },
    orderBy: [{ deliveredAt: 'desc' }, { id: 'desc' }],
  });
  const pending: PendingCodSettlementRow[] = shipments
    .filter((s) => roundHalfUp(s.codCollectedNio).gte(roundHalfUp(s.codAmountNio)))
    .map((s) => ({
      shipmentId: s.id,
      trackingCode: s.trackingCode,
      customerId: s.customerId,
      customerName: s.customer?.fullName ?? null,
      branchId: s.branchId,
      totalBaseNio: s.totalBaseNio.toFixed(2),
      paidBaseNio: s.paidBaseNio.toFixed(2),
      codAmountNio: s.codAmountNio.toFixed(2),
      codCollectedNio: s.codCollectedNio.toFixed(2),
      deliveredAt: s.deliveredAt?.toISOString() ?? null,
    }));
  return { pending };
}
