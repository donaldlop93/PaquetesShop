import { Prisma, type PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { formatDateOnly, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { resolveExchangeRate } from './exchange-rate.service.js';

const LIABILITY_ACCOUNT = '2104.03';
const INCOME_ACCOUNT = '4202.01';

const overageInclude = {
  cashSession: { select: { id: true, closedAt: true, cashierUserId: true } },
  resolvedBy: { select: { id: true, fullName: true } },
} satisfies Prisma.CashOverageInclude;

type OverageWithRelations = Prisma.CashOverageGetPayload<{ include: typeof overageInclude }>;

export interface ListCashOveragesInput {
  branchId?: string;
  status?: 'PENDING_REVIEW' | 'RECLASSIFIED' | 'RECOGNIZED_AS_INCOME';
}

export interface ResolveCashOverageInput {
  resolution: 'RECLASSIFIED' | 'RECOGNIZED_AS_INCOME';
  targetAccountCode?: string | null;
  reason: string;
}

export function serializeCashOverage(overage: OverageWithRelations) {
  return {
    id: overage.id,
    branchId: overage.branchId,
    cashSessionId: overage.cashSessionId,
    cashSessionClosedAt: overage.cashSession.closedAt ? overage.cashSession.closedAt.toISOString() : null,
    currency: overage.currency,
    amountNio: overage.amountNio.toFixed(2),
    amountUsd: overage.amountUsd.toFixed(2),
    status: overage.status,
    journalEntryId: overage.journalEntryId,
    resolutionJournalEntryId: overage.resolutionJournalEntryId,
    resolvedById: overage.resolvedById,
    resolvedByName: overage.resolvedBy?.fullName ?? null,
    resolvedAt: overage.resolvedAt ? overage.resolvedAt.toISOString() : null,
    resolutionReason: overage.resolutionReason,
    createdAt: overage.createdAt.toISOString(),
  };
}

export async function listCashOverages(prisma: PrismaClient, actor: AuthContext, input: ListCashOveragesInput) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');
  if (input.branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(input.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const branchId = input.branchId ?? (actor.role === 'ADMIN' ? undefined : actor.branchId);
  const overages = await prisma.cashOverage.findMany({
    where: {
      ...(branchId ? { branchId } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    include: overageInclude,
    orderBy: [{ createdAt: 'desc' }],
    take: 200,
  });
  return overages.map(serializeCashOverage);
}

export async function resolveCashOverage(
  prisma: PrismaClient,
  id: string,
  input: ResolveCashOverageInput,
  actor: AuthContext,
  ipAddress: string | null,
  holdDays: number,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');
  if (input.resolution === 'RECOGNIZED_AS_INCOME' && actor.role !== 'ADMIN') {
    throw new HttpError(403, 'FORBIDDEN');
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-overage:${id}`}))::text AS lock`;
    const overage = await tx.cashOverage.findUnique({ where: { id }, include: overageInclude });
    if (!overage) throw new HttpError(404, 'CASH_OVERAGE_NOT_FOUND');
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(overage.branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    if (overage.status !== 'PENDING_REVIEW') throw new HttpError(409, 'CASH_OVERAGE_ALREADY_RESOLVED');

    let targetAccountCode = INCOME_ACCOUNT;
    if (input.resolution === 'RECLASSIFIED') {
      targetAccountCode = (input.targetAccountCode ?? '').trim();
      if (!targetAccountCode || targetAccountCode === LIABILITY_ACCOUNT) {
        throw new HttpError(422, 'INVALID_TARGET_ACCOUNT');
      }
      const target = await tx.account.findUnique({ where: { code: targetAccountCode } });
      if (!target || !target.isActive || !target.isPostable) throw new HttpError(422, 'INVALID_TARGET_ACCOUNT');
    } else {
      const closedAt = overage.cashSession.closedAt;
      if (!closedAt || Date.now() - closedAt.getTime() < holdDays * 24 * 60 * 60 * 1000) {
        throw new HttpError(422, 'OVERAGE_HOLD_PERIOD_ACTIVE');
      }
    }

    const amountBaseNio = await resolveOverageBaseNio(tx, overage);
    const description =
      input.resolution === 'RECOGNIZED_AS_INCOME'
        ? `Reconocimiento como ingreso de sobrante de caja ${overage.id}`
        : `Reclasificación de sobrante de caja ${overage.id} a ${targetAccountCode}`;

    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: nicaraguaToday(),
      branchId: overage.branchId,
      sourceModule: 'CASH_OVERAGE_RESOLUTION',
      sourceId: overage.id,
      description,
      createdById: actor.userId,
      lines: [
        {
          accountCode: LIABILITY_ACCOUNT,
          debitBase: amountBaseNio.toFixed(2),
          memo: 'Baja de pasivo por sobrante de caja',
        },
        {
          accountCode: targetAccountCode,
          creditBase: amountBaseNio.toFixed(2),
          memo: input.reason,
        },
      ],
    });

    const updated = await tx.cashOverage.update({
      where: { id },
      data: {
        status: input.resolution,
        resolvedById: actor.userId,
        resolvedAt: new Date(),
        resolutionReason: input.reason,
        resolutionJournalEntryId: entry.id,
      },
      include: overageInclude,
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action:
        input.resolution === 'RECOGNIZED_AS_INCOME'
          ? 'CASH_OVERAGE_RECOGNIZED_AS_INCOME'
          : 'CASH_OVERAGE_RECLASSIFIED',
      entityType: 'CashOverage',
      entityId: overage.id,
      metadata: {
        branchId: overage.branchId,
        targetAccountCode,
        amountBaseNio: amountBaseNio.toFixed(2),
        journalEntryId: entry.id,
        reason: input.reason,
      },
      ipAddress,
    });

    return updated;
  });
}

async function resolveOverageBaseNio(
  tx: Prisma.TransactionClient,
  overage: OverageWithRelations,
): Promise<ReturnType<typeof toDecimal>> {
  if (overage.currency === 'NIO') return roundHalfUp(overage.amountNio);
  if (overage.journalEntryId) {
    const original = await tx.journalEntry.findUnique({
      where: { id: overage.journalEntryId },
      include: { lines: { include: { account: { select: { code: true } } } } },
    });
    const cashLine = original?.lines.find(
      (line) => line.account.code === '1101.02' && line.currency === 'USD',
    );
    if (cashLine) return roundHalfUp(toDecimal(overage.amountUsd).mul(cashLine.exchangeRate));
  }
  const resolved = await resolveExchangeRate(tx as unknown as PrismaClient, nicaraguaToday());
  return roundHalfUp(toDecimal(overage.amountUsd).mul(resolved.exchangeRate.officialRate));
}

export function formatOverageDate(date: Date): string {
  return formatDateOnly(date);
}
