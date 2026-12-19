import type { AccountType, Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { dateOnlyToUtcDate, formatDateOnly, isDateOnlyString, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { computeExpectedCash } from './cash-session.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_LEDGER_STATUSES = ['OPEN', 'PARTIAL', 'OVERDUE'] as const;

type BranchFilter = string | { in: string[] } | undefined;

function resolveBranchFilter(actor: AuthContext, branchId?: string): BranchFilter {
  if (branchId) {
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    return branchId;
  }
  if (actor.role === 'ADMIN') return undefined;
  return actor.branchIds.length ? { in: actor.branchIds } : { in: ['__none__'] };
}

function requireReportRole(actor: AuthContext) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');
}

function parseDateField(value: string | undefined, fallback: string): string {
  const normalized = value ?? fallback;
  if (!isDateOnlyString(normalized)) throw new HttpError(422, 'INVALID_DATE');
  return normalized;
}

function todayNicaragua(): string {
  return nicaraguaToday();
}

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function shiftDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

interface AggregatedLine {
  code: string;
  name: string;
  type: AccountType;
  debit: string;
  credit: string;
  balance: string;
}

async function aggregateEntries(
  prisma: PrismaClient,
  actor: AuthContext,
  options: { branchId?: string; from?: string; to?: string },
) {
  requireReportRole(actor);
  const branchFilter = resolveBranchFilter(actor, options.branchId);
  const where: Prisma.JournalEntryWhereInput = {
    status: { in: ['POSTED', 'REVERSED'] },
  };
  if (branchFilter !== undefined) where.branchId = branchFilter;
  if (options.from || options.to) {
    where.entryDate = {
      ...(options.from ? { gte: dateOnlyToUtcDate(options.from) } : {}),
      ...(options.to ? { lte: dateOnlyToUtcDate(options.to) } : {}),
    };
  }
  const entries = await prisma.journalEntry.findMany({
    where,
    select: {
      lines: {
        select: {
          debitBase: true,
          creditBase: true,
          account: { select: { code: true, name: true, type: true } },
        },
      },
    },
  });
  const byAccount = new Map<string, { code: string; name: string; type: AccountType; debit: ReturnType<typeof toDecimal>; credit: ReturnType<typeof toDecimal> }>();
  for (const entry of entries) {
    for (const line of entry.lines) {
      const key = line.account.code;
      const current = byAccount.get(key) ?? {
        code: line.account.code,
        name: line.account.name,
        type: line.account.type,
        debit: toDecimal(0),
        credit: toDecimal(0),
      };
      current.debit = current.debit.plus(line.debitBase);
      current.credit = current.credit.plus(line.creditBase);
      byAccount.set(key, current);
    }
  }
  const rows: AggregatedLine[] = [...byAccount.values()]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((row) => {
      const debit = roundHalfUp(row.debit);
      const credit = roundHalfUp(row.credit);
      return {
        code: row.code,
        name: row.name,
        type: row.type,
        debit: debit.toFixed(2),
        credit: credit.toFixed(2),
        balance: roundHalfUp(debit.minus(credit)).toFixed(2),
      };
    });
  return rows;
}

function sumRows(rows: AggregatedLine[], types: AccountType[]) {
  let total = toDecimal(0);
  for (const row of rows) {
    if (!types.includes(row.type)) continue;
    const value = toDecimal(row.balance);
    total = total.plus(types.includes('REVENUE') ? value.negated() : types.includes('LIABILITY') || types.includes('EQUITY') ? value.negated() : value);
  }
  return roundHalfUp(total).toFixed(2);
}

export async function getTrialBalance(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; from?: string; to?: string } = {},
) {
  requireReportRole(actor);
  const from = query.from ? parseDateField(query.from, query.from) : undefined;
  const to = parseDateField(query.to, todayNicaragua());
  const rows = await aggregateEntries(prisma, actor, { branchId: query.branchId, from, to });
  let debit = toDecimal(0);
  let credit = toDecimal(0);
  for (const row of rows) {
    debit = debit.plus(row.debit);
    credit = credit.plus(row.credit);
  }
  return {
    from: from ?? null,
    to,
    rows,
    totals: { debit: roundHalfUp(debit).toFixed(2), credit: roundHalfUp(credit).toFixed(2) },
  };
}

export async function getIncomeStatement(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; from?: string; to?: string } = {},
) {
  requireReportRole(actor);
  const today = todayNicaragua();
  const to = parseDateField(query.to, today);
  const from = parseDateField(query.from, monthStart(to));
  const rows = await aggregateEntries(prisma, actor, { branchId: query.branchId, from, to });
  const revenueRows = rows.filter((row) => row.type === 'REVENUE');
  const expenseRows = rows.filter((row) => row.type === 'EXPENSE');
  let revenue = toDecimal(0);
  let expenses = toDecimal(0);
  for (const row of revenueRows) revenue = revenue.plus(toDecimal(row.balance).negated());
  for (const row of expenseRows) expenses = expenses.plus(toDecimal(row.balance));
  const revenueNio = roundHalfUp(revenue);
  const expenseNio = roundHalfUp(expenses);
  return {
    from,
    to,
    revenue: revenueRows,
    expenses: expenseRows,
    totals: {
      revenueNio: revenueNio.toFixed(2),
      expenseNio: expenseNio.toFixed(2),
      netNio: roundHalfUp(revenueNio.minus(expenseNio)).toFixed(2),
      marginPct: revenueNio.gt(0) ? roundHalfUp(revenueNio.minus(expenseNio).div(revenueNio).mul(100)).toFixed(2) : '0.00',
    },
  };
}

export async function getBalanceSheet(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; asOf?: string } = {},
) {
  requireReportRole(actor);
  const asOf = parseDateField(query.asOf, todayNicaragua());
  const rows = await aggregateEntries(prisma, actor, { branchId: query.branchId, to: asOf });
  const assets = rows.filter((row) => row.type === 'ASSET');
  const liabilities = rows.filter((row) => row.type === 'LIABILITY');
  const equity = rows.filter((row) => row.type === 'EQUITY');
  const assetTotal = sumRows(rows, ['ASSET']);
  const liabilityTotal = sumRows(rows, ['LIABILITY']);
  const equityTotal = sumRows(rows, ['EQUITY']);
  const resultRows = rows.filter((row) => row.type === 'REVENUE' || row.type === 'EXPENSE');
  let result = toDecimal(0);
  for (const row of resultRows) {
    result = result.plus(toDecimal(row.balance).negated());
  }
  const resultNio = roundHalfUp(result);
  const totalLiabEq = roundHalfUp(toDecimal(liabilityTotal).plus(equityTotal).plus(resultNio));
  return {
    asOf,
    assets,
    liabilities,
    equity,
    totals: {
      assetsNio: assetTotal,
      liabilitiesNio: liabilityTotal,
      equityNio: equityTotal,
      resultNio: resultNio.toFixed(2),
      liabilitiesAndEquityNio: totalLiabEq.toFixed(2),
      balanced: roundHalfUp(toDecimal(assetTotal).minus(totalLiabEq)).abs().lte('0.05'),
    },
  };
}

type AgingBucket = 'CURRENT' | 'DAYS_1_30' | 'DAYS_31_60' | 'DAYS_61_90' | 'DAYS_OVER_90';

function agingBucket(dueDate: Date, asOfDate: Date): { bucket: AgingBucket; daysOverdue: number } {
  const daysOverdue = Math.floor((asOfDate.getTime() - dueDate.getTime()) / DAY_MS);
  if (daysOverdue <= 0) return { bucket: 'CURRENT', daysOverdue: Math.max(0, daysOverdue) };
  if (daysOverdue <= 30) return { bucket: 'DAYS_1_30', daysOverdue };
  if (daysOverdue <= 60) return { bucket: 'DAYS_31_60', daysOverdue };
  if (daysOverdue <= 90) return { bucket: 'DAYS_61_90', daysOverdue };
  return { bucket: 'DAYS_OVER_90', daysOverdue };
}

function emptyAgingTotals() {
  return { CURRENT: toDecimal(0), DAYS_1_30: toDecimal(0), DAYS_31_60: toDecimal(0), DAYS_61_90: toDecimal(0), DAYS_OVER_90: toDecimal(0) };
}

function serializeAgingTotals(totals: ReturnType<typeof emptyAgingTotals>) {
  return {
    CURRENT: totals.CURRENT.toFixed(2),
    DAYS_1_30: totals.DAYS_1_30.toFixed(2),
    DAYS_31_60: totals.DAYS_31_60.toFixed(2),
    DAYS_61_90: totals.DAYS_61_90.toFixed(2),
    DAYS_OVER_90: totals.DAYS_OVER_90.toFixed(2),
    total: roundHalfUp(
      totals.CURRENT.plus(totals.DAYS_1_30).plus(totals.DAYS_31_60).plus(totals.DAYS_61_90).plus(totals.DAYS_OVER_90),
    ).toFixed(2),
  };
}

export async function getArAging(prisma: PrismaClient, actor: AuthContext, query: { branchId?: string; asOf?: string } = {}) {
  requireReportRole(actor);
  const asOf = parseDateField(query.asOf, todayNicaragua());
  const asOfDate = dateOnlyToUtcDate(asOf);
  const branchFilter = resolveBranchFilter(actor, query.branchId);
  const where: Prisma.CustomerLedgerEntryWhereInput = {
    status: { in: [...OPEN_LEDGER_STATUSES] },
    balanceNio: { gt: 0 },
  };
  if (branchFilter !== undefined) where.branchId = branchFilter;
  const entries = await prisma.customerLedgerEntry.findMany({
    where,
    include: { customer: { select: { code: true, fullName: true } }, shipment: { select: { trackingCode: true } } },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });
  const totals = emptyAgingTotals();
  const rows = entries.map((entry) => {
    const due = entry.dueDate ?? entry.createdAt; const { bucket, daysOverdue } = agingBucket(due, asOfDate);
    totals[bucket] = totals[bucket].plus(entry.balanceNio);
    return {
      id: entry.id,
      customerId: entry.customerId,
      customerCode: entry.customer.code,
      customerName: entry.customer.fullName,
      shipmentTrackingCode: entry.shipment?.trackingCode ?? null,
      description: entry.description,
      dueDate: entry.dueDate ? formatDateOnly(entry.dueDate) : null,
      daysOverdue,
      bucket,
      balanceNio: entry.balanceNio.toFixed(2),
      status: entry.status,
    };
  });
  return { asOf, rows, totals: serializeAgingTotals(totals) };
}

export async function getApAging(prisma: PrismaClient, actor: AuthContext, query: { branchId?: string; asOf?: string } = {}) {
  requireReportRole(actor);
  const asOf = parseDateField(query.asOf, todayNicaragua());
  const asOfDate = dateOnlyToUtcDate(asOf);
  const branchFilter = resolveBranchFilter(actor, query.branchId);
  const where: Prisma.PayableWhereInput = {};
  if (branchFilter !== undefined) where.branchId = branchFilter;
  const payables = await prisma.payable.findMany({
    where,
    include: {
      supplier: { select: { name: true } },
      installments: { orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });
  const totals = emptyAgingTotals();
  const entries: Array<{ dueDate: Date; payableId: string; installmentNumber: number; row: Record<string, unknown> }> = [];
  for (const payable of payables) {
    if (payable.installments.length > 0) {
      for (const installment of payable.installments) {
        const balance = roundHalfUp(toDecimal(installment.amountBaseNio).minus(installment.paidBaseNio));
        if (!balance.gt(0)) continue;
        const { bucket, daysOverdue } = agingBucket(installment.dueDate, asOfDate);
        totals[bucket] = totals[bucket].plus(balance);
        entries.push({
          dueDate: installment.dueDate,
          payableId: payable.id,
          installmentNumber: installment.installmentNumber,
          row: {
            id: installment.id,
            payableId: payable.id,
            installmentNumber: installment.installmentNumber,
            supplierName: payable.supplier.name,
            invoiceNumber: payable.invoiceNumber,
            currency: payable.currency,
            dueDate: formatDateOnly(installment.dueDate),
            daysOverdue,
            bucket,
            balanceNio: balance.toFixed(2),
          },
        });
      }
      continue;
    }
    const balance = roundHalfUp(toDecimal(payable.totalBaseNio).minus(payable.paidBaseNio));
    if (!balance.gt(0)) continue;
    const { bucket, daysOverdue } = agingBucket(payable.dueDate, asOfDate);
    totals[bucket] = totals[bucket].plus(balance);
    entries.push({
      dueDate: payable.dueDate,
      payableId: payable.id,
      installmentNumber: 0,
      row: {
        id: payable.id,
        supplierName: payable.supplier.name,
        invoiceNumber: payable.invoiceNumber,
        currency: payable.currency,
        dueDate: formatDateOnly(payable.dueDate),
        daysOverdue,
        bucket,
        balanceNio: balance.toFixed(2),
      },
    });
  }
  entries.sort((a, b) => {
    const byDue = a.dueDate.getTime() - b.dueDate.getTime();
    if (byDue !== 0) return byDue;
    if (a.payableId !== b.payableId) return a.payableId.localeCompare(b.payableId);
    return a.installmentNumber - b.installmentNumber;
  });
  return { asOf, rows: entries.map((entry) => entry.row), totals: serializeAgingTotals(totals) };
}

export async function getCashierDashboard(prisma: PrismaClient, actor: AuthContext, query: { branchId?: string } = {}) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CAJERO') throw new HttpError(403, 'FORBIDDEN');
  const branchId = query.branchId ?? actor.branchId;
  if (!branchId) throw new HttpError(422, 'BRANCH_REQUIRED');
  if (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) throw new HttpError(403, 'BRANCH_FORBIDDEN');
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true } });
  if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND');
  const today = todayNicaragua();
  const todayStart = dateOnlyToUtcDate(today);
  const todayEnd = new Date(todayStart.getTime() + DAY_MS);
  const oldCutoff = shiftDays(todayStart, -7);
  const [inJinotega, inTransit, inRoute, deliveredToday, activeErrands, openSession] = await Promise.all([
    prisma.shipment.findMany({
      where: { branchId, status: 'EN_BODEGA_JINOTEGA' },
      select: { modality: true, enteredJinotegaAt: true },
    }),
    prisma.shipment.count({ where: { branchId, status: { in: ['EN_BODEGA_MIAMI', 'EN_TRANSITO', 'EN_PAIS_DESTINO'] } } }),
    prisma.shipment.findMany({
      where: { branchId, status: 'EN_RUTA_ENTREGA' },
      select: { totalBaseNio: true, paidBaseNio: true },
    }),
    prisma.shipment.count({ where: { branchId, status: 'ENTREGADO', deliveredAt: { gte: todayStart, lt: todayEnd } } }),
    prisma.generalErrand.count({ where: { branchId, status: { in: ['ASIGNADO', 'EN_PROCESO'] } } }),
    prisma.cashRegisterSession.findFirst({ where: { branchId, status: 'OPEN' }, orderBy: { openedAt: 'desc' } }),
  ]);
  let pendingInRoute = toDecimal(0);
  for (const shipment of inRoute) {
    pendingInRoute = pendingInRoute.plus(toDecimal(shipment.totalBaseNio).minus(shipment.paidBaseNio));
  }
  let drawer: { open: boolean; sessionId: string | null; expectedCashNio: string; expectedCashUsd: string } = {
    open: false,
    sessionId: null,
    expectedCashNio: '0.00',
    expectedCashUsd: '0.00',
  };
  if (openSession) {
    const expected = await computeExpectedCash(prisma, openSession);
    drawer = {
      open: true,
      sessionId: openSession.id,
      expectedCashNio: expected.nio.toFixed(2),
      expectedCashUsd: expected.usd.toFixed(2),
    };
  }
  return {
    branchId,
    asOfDate: today,
    jinotega: {
      total: inJinotega.length,
      air: inJinotega.filter((item) => item.modality === 'AIR').length,
      mar: inJinotega.filter((item) => item.modality === 'MAR').length,
      national: inJinotega.filter((item) => item.modality === 'NATIONAL').length,
      over7Days: inJinotega.filter((item) => item.enteredJinotegaAt !== null && item.enteredJinotegaAt < oldCutoff).length,
    },
    enTransito: inTransit,
    enRuta: { count: inRoute.length, pendingCollectionNio: roundHalfUp(pendingInRoute).toFixed(2) },
    deliveredToday,
    activeErrands,
    openCashSession: drawer,
  };
}

export async function getExecutiveDashboard(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; from?: string; to?: string } = {},
) {
  requireReportRole(actor);
  const today = todayNicaragua();
  const to = parseDateField(query.to, today);
  const from = parseDateField(query.from, monthStart(to));
  const branchFilter = resolveBranchFilter(actor, query.branchId);
  const income = await getIncomeStatement(prisma, actor, { branchId: query.branchId, from, to });
  const rows = await aggregateEntries(prisma, actor, { branchId: query.branchId, from, to });
  let cashFlow = toDecimal(0);
  for (const row of rows) {
    if (!/^110[12]\./.test(row.code)) continue;
    const value = toDecimal(row.debit).minus(toDecimal(row.credit));
    cashFlow = cashFlow.plus(value);
  }
  const shipmentWhere: Prisma.ShipmentWhereInput = {
    createdAt: { gte: dateOnlyToUtcDate(from), lt: new Date(dateOnlyToUtcDate(to).getTime() + DAY_MS) },
  };
  if (branchFilter !== undefined) shipmentWhere.branchId = branchFilter;
  const shipments = await prisma.shipment.findMany({
    where: shipmentWhere,
    select: { modality: true, totalBaseNio: true, paidBaseNio: true },
  });
  const modalityMap = new Map<string, { modality: string; count: number; totalBaseNio: ReturnType<typeof toDecimal>; paidBaseNio: ReturnType<typeof toDecimal> }>();
  for (const modality of ['AIR', 'MAR', 'NATIONAL']) {
    modalityMap.set(modality, { modality, count: 0, totalBaseNio: toDecimal(0), paidBaseNio: toDecimal(0) });
  }
  for (const shipment of shipments) {
    const current = modalityMap.get(shipment.modality) ?? {
      modality: shipment.modality,
      count: 0,
      totalBaseNio: toDecimal(0),
      paidBaseNio: toDecimal(0),
    };
    current.count += 1;
    current.totalBaseNio = current.totalBaseNio.plus(shipment.totalBaseNio);
    current.paidBaseNio = current.paidBaseNio.plus(shipment.paidBaseNio);
    modalityMap.set(shipment.modality, current);
  }
  const errandWhere: Prisma.GeneralErrandWhereInput = {
    createdAt: { gte: dateOnlyToUtcDate(from), lt: new Date(dateOnlyToUtcDate(to).getTime() + DAY_MS) },
    status: { not: 'ANULADO' },
  };
  if (branchFilter !== undefined) errandWhere.branchId = branchFilter;
  const errands = await prisma.generalErrand.findMany({ where: errandWhere, select: { serviceFeeNio: true } });
  const errandFees = roundHalfUp(errands.reduce((sum, item) => sum.plus(item.serviceFeeNio), toDecimal(0)));
  return {
    from,
    to,
    kpis: {
      revenueNio: income.totals.revenueNio,
      expensesNio: income.totals.expenseNio,
      netNio: income.totals.netNio,
      marginPct: income.totals.marginPct,
      cashFlowNio: roundHalfUp(cashFlow).toFixed(2),
    },
    byModality: [...modalityMap.values()].map((row) => ({
      modality: row.modality,
      count: row.count,
      totalBaseNio: roundHalfUp(row.totalBaseNio).toFixed(2),
      paidBaseNio: roundHalfUp(row.paidBaseNio).toFixed(2),
    })),
    errands: { count: errands.length, serviceFeesNio: errandFees.toFixed(2) },
  };
}

