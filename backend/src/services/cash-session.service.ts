import type { CashRegisterSession, Currency, Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { dateOnlyToUtcDate, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export interface OpenCashSessionInput {
  branchId: string;
  openingCashNio: string;
  openingCashUsd: string;
}

export interface CloseCashSessionInput {
  countedCashNio: string;
  countedCashUsd: string;
}

export interface CashSessionActor {
  userId: string;
  role: string;
}

type Db = PrismaClient | Prisma.TransactionClient;

function serializeBase(session: CashRegisterSession) {
  return {
    id: session.id,
    branchId: session.branchId,
    cashierUserId: session.cashierUserId,
    status: session.status,
    openingCashNio: session.openingCashNio.toFixed(2),
    openingCashUsd: session.openingCashUsd.toFixed(2),
    openedAt: session.openedAt.toISOString(),
    closedAt: session.closedAt ? session.closedAt.toISOString() : null,
  };
}

export function serializeOpenCashSession(session: CashRegisterSession) {
  return serializeBase(session);
}

export function serializeClosedCashSession(session: CashRegisterSession) {
  return {
    ...serializeBase(session),
    expectedCashNio: session.expectedCashNio.toFixed(2),
    expectedCashUsd: session.expectedCashUsd.toFixed(2),
    countedCashNio: session.countedCashNio?.toFixed(2) ?? null,
    countedCashUsd: session.countedCashUsd?.toFixed(2) ?? null,
    varianceNio: session.varianceNio?.toFixed(2) ?? null,
    varianceUsd: session.varianceUsd?.toFixed(2) ?? null,
  };
}

export async function openCashSession(
  prisma: PrismaClient,
  input: OpenCashSessionInput,
  actor: CashSessionActor,
  ipAddress?: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session-open:${input.branchId}:${actor.userId}`}))::text AS lock`;
    const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');
    const existing = await tx.cashRegisterSession.findFirst({
      where: { branchId: input.branchId, cashierUserId: actor.userId, status: 'OPEN' },
    });
    if (existing) throw new HttpError(409, 'OPEN_CASH_SESSION_EXISTS');

    const session = await tx.cashRegisterSession.create({
      data: {
        branchId: input.branchId,
        cashierUserId: actor.userId,
        openingCashNio: roundHalfUp(input.openingCashNio).toFixed(2),
        openingCashUsd: roundHalfUp(input.openingCashUsd).toFixed(2),
      },
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'CASH_SESSION_OPENED',
      entityType: 'CashRegisterSession',
      entityId: session.id,
      metadata: {
        branchId: session.branchId,
        openingCashNio: session.openingCashNio.toFixed(2),
        openingCashUsd: session.openingCashUsd.toFixed(2),
      },
      ipAddress,
    });
    return session;
  });
}

export async function getCurrentCashSession(prisma: PrismaClient, userId: string, branchId: string) {
  return prisma.cashRegisterSession.findFirst({
    where: { cashierUserId: userId, branchId, status: 'OPEN' },
    orderBy: { openedAt: 'desc' },
  });
}

async function resolveRateInTx(tx: Prisma.TransactionClient): Promise<{ rate: ReturnType<typeof toDecimal>; rateDate: Date }> {
  const today = dateOnlyToUtcDate(nicaraguaToday());
  const row = await tx.exchangeRate.findFirst({
    where: { rateDate: { lte: today } },
    orderBy: { rateDate: 'desc' },
  });
  if (!row) throw new HttpError(404, 'EXCHANGE_RATE_NOT_FOUND');
  return { rate: toDecimal(row.officialRate), rateDate: row.rateDate };
}

export async function computeExpectedCash(
  tx: PrismaClient | Prisma.TransactionClient,
  session: CashRegisterSession,
): Promise<{ nio: ReturnType<typeof toDecimal>; usd: ReturnType<typeof toDecimal> }> {
  const tenders = await tx.paymentTender.findMany({
    where: { payment: { cashSessionId: session.id } },
    select: { method: true, currency: true, amountOrig: true },
  });
  const expenses = await tx.businessExpense.findMany({
    where: { cashSessionId: session.id },
    select: { paymentAcctCode: true, currency: true, amountOriginal: true },
  });
  const payablePayments = await tx.payablePayment.findMany({
    where: { cashSessionId: session.id },
    select: { paymentAcctCode: true, currency: true, amountOriginal: true },
  });
  const codSettlements = await tx.codSettlement.findMany({
    where: { cashSessionId: session.id, paymentAcctCode: '1101.01' },
    select: { netPayableNio: true },
  });

  let nio = toDecimal(session.openingCashNio);
  let usd = toDecimal(session.openingCashUsd);

  for (const tender of tenders) {
    if (tender.method === 'CASH_NIO' && tender.currency === 'NIO') nio = nio.plus(tender.amountOrig);
    else if (tender.method === 'CASH_USD' && tender.currency === 'USD') usd = usd.plus(tender.amountOrig);
    else if (tender.method === 'CHANGE_RETURN') {
      if (tender.currency === 'NIO') nio = nio.minus(tender.amountOrig);
      else usd = usd.minus(tender.amountOrig);
    }
  }
  for (const expense of expenses) {
    if (expense.paymentAcctCode === '1101.01' && expense.currency === 'NIO') nio = nio.minus(expense.amountOriginal);
    if (expense.paymentAcctCode === '1101.02' && expense.currency === 'USD') usd = usd.minus(expense.amountOriginal);
  }
  for (const payment of payablePayments) {
    if (payment.paymentAcctCode === '1101.01' && payment.currency === 'NIO') nio = nio.minus(payment.amountOriginal);
    if (payment.paymentAcctCode === '1101.02' && payment.currency === 'USD') usd = usd.minus(payment.amountOriginal);
  }
  for (const settlement of codSettlements) {
    nio = nio.minus(settlement.netPayableNio);
  }
  const settledReceivables = await tx.employeeReceivable.findMany({
    where: { settlementCashSessionId: session.id, status: 'SETTLED' },
    select: { amountNio: true },
  });
  for (const receivable of settledReceivables) {
    nio = nio.plus(receivable.amountNio);
  }
  const routeRuns = await tx.deliveryRun.findMany({
    where: { settledCashSessionId: session.id, status: 'SETTLED' },
    select: { collectedCashNio: true, collectedCashUsd: true, courierFeeNio: true },
  });
  for (const run of routeRuns) {
    nio = nio.plus(run.collectedCashNio).minus(run.courierFeeNio);
    usd = usd.plus(run.collectedCashUsd);
  }
  if (nio.lt(0) || usd.lt(0)) throw new HttpError(422, 'INVALID_CASH_BALANCE');
  return { nio: roundHalfUp(nio), usd: roundHalfUp(usd) };
}

export async function closeCashSession(
  prisma: PrismaClient,
  sessionId: string,
  input: CloseCashSessionInput,
  actor: CashSessionActor,
  ipAddress?: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${sessionId}`}))::text AS lock`;
    const session = await tx.cashRegisterSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
    if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) {
      throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');
    }
    if (session.status === 'CLOSED') throw new HttpError(409, 'CASH_SESSION_CLOSED');

    const expected = await computeExpectedCash(tx, session);
    const countedNio = roundHalfUp(input.countedCashNio);
    const countedUsd = roundHalfUp(input.countedCashUsd);
    const varianceNio = roundHalfUp(countedNio.minus(expected.nio));
    const varianceUsd = roundHalfUp(countedUsd.minus(expected.usd));

    const shortfallNio = varianceNio.lt(0) ? varianceNio.abs() : toDecimal(0);
    const shortfallUsd = varianceUsd.lt(0) ? varianceUsd.abs() : toDecimal(0);
    const overageNio = varianceNio.gt(0) ? varianceNio : toDecimal(0);
    const overageUsd = varianceUsd.gt(0) ? varianceUsd : toDecimal(0);
    const hasShortage = shortfallNio.gt(0) || shortfallUsd.gt(0);

    let employeeId: string | null = null;
    let rateUsed: ReturnType<typeof toDecimal> | null = null;
    let rateDate: Date | null = null;
    let shortfallBaseNio = toDecimal(0);

    if (hasShortage) {
      const cashier = await tx.user.findUnique({
        where: { id: session.cashierUserId },
        include: { employee: { select: { id: true } } },
      });
      employeeId = cashier?.employee?.id ?? null;
      if (!employeeId) throw new HttpError(422, 'CASHIER_EMPLOYEE_PROFILE_REQUIRED');
      if (shortfallUsd.gt(0)) {
        const resolved = await resolveRateInTx(tx);
        rateUsed = resolved.rate;
        rateDate = resolved.rateDate;
      }
      shortfallBaseNio = roundHalfUp(
        shortfallNio.plus(shortfallUsd.mul(rateUsed ?? toDecimal(1))),
      );
    }

    const updated = await tx.cashRegisterSession.update({
      where: { id: session.id },
      data: {
        status: 'CLOSED',
        expectedCashNio: expected.nio.toFixed(2),
        expectedCashUsd: expected.usd.toFixed(2),
        countedCashNio: countedNio.toFixed(2),
        countedCashUsd: countedUsd.toFixed(2),
        varianceNio: varianceNio.toFixed(2),
        varianceUsd: varianceUsd.toFixed(2),
        closedAt: new Date(),
      },
    });

    const overageIds: string[] = [];
    const overageRecords: Array<{ id: string; currency: Currency; amount: ReturnType<typeof toDecimal> }> = [];
    if (overageUsd.gt(0) && !rateUsed) {
      const resolved = await resolveRateInTx(tx);
      rateUsed = resolved.rate;
      rateDate = resolved.rateDate;
    }
    for (const overage of [
      ...(overageNio.gt(0) ? [{ currency: 'NIO' as const, amount: overageNio }] : []),
      ...(overageUsd.gt(0) ? [{ currency: 'USD' as const, amount: overageUsd }] : []),
    ]) {
      const record = await tx.cashOverage.create({
        data: {
          branchId: session.branchId,
          cashSessionId: session.id,
          currency: overage.currency,
          amountNio: overage.currency === 'NIO' ? overage.amount.toFixed(2) : '0.00',
          amountUsd: overage.currency === 'USD' ? overage.amount.toFixed(2) : '0.00',
          status: 'PENDING_REVIEW',
        },
      });
      overageIds.push(record.id);
      overageRecords.push({ ...overage, id: record.id });
    }

    let overageJournalEntryId: string | null = null;
    if (overageRecords.length > 0) {
      const lines = [] as Array<Record<string, unknown>>;
      for (const overage of overageRecords) {
        if (overage.currency === 'NIO') {
          lines.push({
            accountCode: '1101.01',
            debitBase: overage.amount.toFixed(2),
            creditBase: '0.00',
            currency: 'NIO',
            amountOriginal: overage.amount.toFixed(2),
            exchangeRate: '1.0000',
            memo: `Sobrante arqueo caja NIO ${session.id}`,
          });
          lines.push({
            accountCode: '2104.03',
            debitBase: '0.00',
            creditBase: overage.amount.toFixed(2),
            currency: 'NIO',
            amountOriginal: overage.amount.toFixed(2),
            exchangeRate: '1.0000',
            memo: `Sobrante de caja por identificar ${session.id}`,
          });
        } else {
          const usdBase = roundHalfUp(overage.amount.mul(rateUsed ?? toDecimal(1)));
          lines.push({
            accountCode: '1101.02',
            debitBase: usdBase.toFixed(2),
            creditBase: '0.00',
            currency: 'USD',
            amountOriginal: overage.amount.toFixed(2),
            exchangeRate: (rateUsed ?? toDecimal(1)).toFixed(4),
            memo: `Sobrante arqueo caja USD ${session.id}`,
          });
          lines.push({
            accountCode: '2104.03',
            debitBase: '0.00',
            creditBase: usdBase.toFixed(2),
            currency: 'NIO',
            amountOriginal: usdBase.toFixed(2),
            exchangeRate: '1.0000',
            memo: `Sobrante de caja por identificar ${session.id}`,
          });
        }
      }
      const overageEntry = await postJournalEntryInTransaction(tx, {
        entryDate: nicaraguaToday(),
        branchId: session.branchId,
        sourceModule: 'CASH_OVERAGE',
        sourceId: session.id,
        description: `Arqueo ciego caja ${session.id} - sobrante pendiente por identificar`,
        createdById: actor.userId,
        lines: lines as never,
      });
      overageJournalEntryId = overageEntry.id;
      await tx.cashOverage.updateMany({
        where: { id: { in: overageIds } },
        data: { journalEntryId: overageEntry.id },
      });
    }

    let receivableId: string | null = null;
    let journalEntryId: string | null = null;
    if (hasShortage && employeeId) {
      const lines = [] as Array<Record<string, unknown>>;
      if (shortfallNio.gt(0)) {
        lines.push({
          accountCode: '1103.02',
          debitBase: shortfallNio.toFixed(2),
          creditBase: '0.00',
          currency: 'NIO',
          amountOriginal: shortfallNio.toFixed(2),
          exchangeRate: '1.0000',
          employeeId,
          memo: `Faltante arqueo caja NIO ${session.id}`,
        });
        lines.push({
          accountCode: '1101.01',
          debitBase: '0.00',
          creditBase: shortfallNio.toFixed(2),
          currency: 'NIO',
          amountOriginal: shortfallNio.toFixed(2),
          exchangeRate: '1.0000',
          memo: `Faltante arqueo caja NIO ${session.id}`,
        });
      }
      if (shortfallUsd.gt(0) && rateUsed) {
        const usdBase = roundHalfUp(shortfallUsd.mul(rateUsed));
        lines.push({
          accountCode: '1103.02',
          debitBase: usdBase.toFixed(2),
          creditBase: '0.00',
          currency: 'USD',
          amountOriginal: shortfallUsd.toFixed(2),
          exchangeRate: rateUsed.toFixed(4),
          employeeId,
          memo: `Faltante arqueo caja USD ${session.id}`,
        });
        lines.push({
          accountCode: '1101.02',
          debitBase: '0.00',
          creditBase: usdBase.toFixed(2),
          currency: 'USD',
          amountOriginal: shortfallUsd.toFixed(2),
          exchangeRate: rateUsed.toFixed(4),
          memo: `Faltante arqueo caja USD ${session.id}`,
        });
      }
      const entry = await postJournalEntryInTransaction(tx, {
        entryDate: nicaraguaToday(),
        branchId: session.branchId,
        sourceModule: 'CASH_SESSION',
        sourceId: session.id,
        description: `Arqueo ciego caja ${session.id} - faltante`,
        createdById: actor.userId,
        lines: lines as never,
      });
      journalEntryId = entry.id;
      const receivable = await tx.employeeReceivable.create({
        data: {
          employeeId,
          branchId: session.branchId,
          sourceType: 'CASH_SHORTAGE',
          cashSessionId: session.id,
          amountNio: shortfallBaseNio.toFixed(2),
          status: 'OPEN',
          originJournalEntryId: entry.id,
          notes: `Faltante arqueo sesion ${session.id}. NIO ${shortfallNio.toFixed(2)} / USD ${shortfallUsd.toFixed(2)} @ ${(rateUsed ?? toDecimal(1)).toFixed(4)}`,
        },
      });
      receivableId = receivable.id;
    }

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'CASH_SESSION_CLOSED',
      entityType: 'CashRegisterSession',
      entityId: session.id,
      metadata: {
        branchId: session.branchId,
        expectedCashNio: expected.nio.toFixed(2),
        expectedCashUsd: expected.usd.toFixed(2),
        countedCashNio: countedNio.toFixed(2),
        countedCashUsd: countedUsd.toFixed(2),
        varianceNio: varianceNio.toFixed(2),
        varianceUsd: varianceUsd.toFixed(2),
        overageIds,
        overageJournalEntryId,
        receivableId,
        journalEntryId,
      },
      ipAddress,
    });

    return updated;
  });
}
