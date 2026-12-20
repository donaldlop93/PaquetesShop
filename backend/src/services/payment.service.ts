import type { Currency, Prisma, PrismaClient, TenderMethod } from '@prisma/client';
import type { AuthContext } from '../types/express.js';
import { HttpError } from '../http/errors.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { dateOnlyToUtcDate, formatDateOnly, nicaraguaToday } from '../utils/accounting-date.js';
import { mulRound, roundHalfUp, toDecimal } from '../utils/decimal.js';

export interface PaymentAllocationInput {
  shipmentId: string;
  amountBaseNio: string;
}

export interface PaymentTenderInput {
  method: TenderMethod;
  currency: Currency;
  amountOrig: string;
  referenceCode?: string | null;
}

export interface CreatePaymentInput {
  idempotencyKey: string;
  branchId?: string | null;
  cashSessionId?: string | null;
  customerId: string;
  allocations: PaymentAllocationInput[];
  tenders: PaymentTenderInput[];
  useCredit?: boolean;
  creditExceptionReason?: string | null;
}

const CASH_ACCOUNTS: Record<'NIO' | 'USD', string> = { NIO: '1101.01', USD: '1101.02' };

function minDecimal<T extends { lt(other: T): boolean }>(a: T, b: T): T {
  return a.lt(b) ? a : b;
}

function tenderDebitAccount(method: TenderMethod, currency: Currency): string {
  switch (method) {
    case 'CASH_NIO':
      return '1101.01';
    case 'CASH_USD':
      return '1101.02';
    case 'TRANSFER_NIO':
      return '1102.01';
    case 'TRANSFER_USD':
      return '1102.02';
    case 'CARD_POS':
      return currency === 'USD' ? '1102.02' : '1102.01';
    default:
      return CASH_ACCOUNTS[currency as 'NIO' | 'USD'];
  }
}

function assertBranch(actor: AuthContext, branchId: string): void {
  if (actor.role === 'ADMIN') return;
  if (!actor.branchIds.includes(branchId)) throw new HttpError(403, 'BRANCH_FORBIDDEN');
}

async function resolveRate(tx: Prisma.TransactionClient) {
  const today = dateOnlyToUtcDate(nicaraguaToday());
  const row = await tx.exchangeRate.findFirst({ where: { rateDate: { lte: today } }, orderBy: { rateDate: 'desc' } });
  if (!row) throw new HttpError(404, 'EXCHANGE_RATE_NOT_FOUND');
  return toDecimal(row.officialRate);
}

function addCalendarDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return dateOnlyToUtcDate(formatDateOnly(next));
}

function normalizeReason(reason: string | null | undefined): string | null {
  const trimmed = reason?.trim();
  return trimmed ? trimmed : null;
}

function canonicalPayload(input: {
  branchId: string;
  customerId: string;
  cashSessionId: string | null;
  useCredit: boolean;
  creditExceptionReason: string | null;
  allocations: Array<{ shipmentId: string; amountBaseNio: Prisma.Decimal | string }>;
  tenders: Array<{ method: TenderMethod; currency: Currency; amountOrig: Prisma.Decimal | string; referenceCode: string | null }>;
}) {
  return JSON.stringify({
    branchId: input.branchId,
    customerId: input.customerId,
    cashSessionId: input.cashSessionId,
    useCredit: input.useCredit,
    creditExceptionReason: input.creditExceptionReason,
    allocations: input.allocations
      .map((a) => ({ shipmentId: a.shipmentId, amount: toDecimal(a.amountBaseNio).toFixed(2) }))
      .sort((a, b) => `${a.shipmentId}:${a.amount}`.localeCompare(`${b.shipmentId}:${b.amount}`)),
    tenders: input.tenders
      .map((t) => ({
        method: t.method,
        currency: t.currency,
        amount: toDecimal(t.amountOrig).toFixed(2),
        referenceCode: t.referenceCode ?? null,
      }))
      .sort((a, b) =>
        `${a.method}:${a.currency}:${a.amount}:${a.referenceCode ?? ''}`.localeCompare(
          `${b.method}:${b.currency}:${b.amount}:${b.referenceCode ?? ''}`,
        ),
      ),
  });
}

type PaymentWithRelations = Prisma.PaymentGetPayload<{
  include: { tenders: true; allocations: { include: { shipment: { select: { trackingCode: true } } } }; ledgerEntries: true };
}>;

export type PaymentWithCustomer = Prisma.PaymentGetPayload<{
  include: {
    tenders: true;
    allocations: { include: { shipment: { select: { trackingCode: true } } } };
    ledgerEntries: true;
    customer: { select: { id: true; code: true; fullName: true } };
  };
}>;

export interface ListPaymentsInput {
  branchId?: string;
  customerId?: string;
  page: number;
  limit: number;
}

export function serializePaymentListItem(payment: PaymentWithCustomer) {
  return {
    ...serializePayment(payment),
    customer: payment.customer,
  };
}

export async function listPayments(
  prisma: PrismaClient,
  actor: AuthContext,
  input: ListPaymentsInput,
): Promise<{ payments: PaymentWithCustomer[]; total: number }> {
  const where: Prisma.PaymentWhereInput = {};
  if (input.customerId) where.customerId = input.customerId;
  if (input.branchId) {
    assertBranch(actor, input.branchId);
    where.branchId = input.branchId;
  } else if (actor.role !== 'ADMIN') {
    where.branchId = { in: actor.branchIds };
  }
  const skip = (input.page - 1) * input.limit;
  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        tenders: true,
        allocations: { include: { shipment: { select: { trackingCode: true } } } },
        ledgerEntries: true,
        customer: { select: { id: true, code: true, fullName: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: input.limit,
    }),
    prisma.payment.count({ where }),
  ]);
  return { payments, total };
}

export function serializePayment(payment: PaymentWithRelations) {
  const nonChange = payment.tenders.filter((tender) => tender.method !== 'CHANGE_RETURN');
  const change = payment.tenders.filter((tender) => tender.method === 'CHANGE_RETURN');
  const totalTendered = nonChange
    .reduce((sum, tender) => sum.plus(tender.amountBaseNio), toDecimal(0))
    .minus(change.reduce((sum, tender) => sum.plus(tender.amountBaseNio), toDecimal(0)));
  const creditAmount = payment.ledgerEntries
    .filter((entry) => entry.entryType === 'CREDIT_SALE')
    .reduce((sum, entry) => sum.plus(entry.amountBaseNio), toDecimal(0));
  return {
    id: payment.id,
    receiptNumber: payment.receiptNumber,
    branchId: payment.branchId,
    cashSessionId: payment.cashSessionId,
    customerId: payment.customerId,
    exchangeRate: payment.exchangeRate.toFixed(4),
    totalAppliedNio: payment.totalAppliedNio.toFixed(2),
    totalTenderedNio: roundHalfUp(totalTendered).toFixed(2),
    creditAmountNio: creditAmount.toFixed(2),
    dueDate: payment.dueDate ? formatDateOnly(payment.dueDate) : null,
    journalEntryId: payment.journalEntryId,
    createdAt: payment.createdAt.toISOString(),
    tenders: payment.tenders.map((tender) => ({
      id: tender.id,
      method: tender.method,
      currency: tender.currency,
      amountOrig: tender.amountOrig.toFixed(2),
      exchangeRate: tender.exchangeRate.toFixed(4),
      amountBaseNio: tender.amountBaseNio.toFixed(2),
      referenceCode: tender.referenceCode,
    })),
    allocations: payment.allocations.map((allocation) => ({
      id: allocation.id,
      shipmentId: allocation.shipmentId,
      shipmentTrackingCode: allocation.shipment?.trackingCode ?? null,
      allocatedBaseNio: allocation.allocatedBaseNio.toFixed(2),
    })),
    ledgerEntries: payment.ledgerEntries.map((entry) => ({
      id: entry.id,
      shipmentId: entry.shipmentId,
      entryType: entry.entryType,
      dueDate: entry.dueDate ? formatDateOnly(entry.dueDate) : null,
      amountBaseNio: entry.amountBaseNio.toFixed(2),
      paidBaseNio: entry.paidBaseNio.toFixed(2),
      balanceNio: entry.balanceNio.toFixed(2),
      status: entry.status,
    })),
  };
}

async function findPayment(prisma: PrismaClient, id: string) {
  return prisma.payment.findUnique({
    where: { id },
    include: { tenders: true, allocations: { include: { shipment: { select: { trackingCode: true } } } }, ledgerEntries: true },
  });
}

export async function getPayment(prisma: PrismaClient, actor: AuthContext, id: string) {
  const payment = await findPayment(prisma, id);
  if (!payment) throw new HttpError(404, 'PAYMENT_NOT_FOUND');
  assertBranch(actor, payment.branchId);
  return payment;
}

export async function createPayment(
  prisma: PrismaClient,
  input: CreatePaymentInput,
  actor: AuthContext,
  ipAddress?: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment:${input.idempotencyKey}`}))::text AS lock`;

    const normalizedTenders = input.tenders.map((tender) => ({
      ...tender,
      amountOrig: roundHalfUp(tender.amountOrig),
      referenceCode: tender.referenceCode?.trim() || null,
    }));
    const normalizedAllocations = input.allocations.map((allocation) => ({
      shipmentId: allocation.shipmentId,
      amountBaseNio: roundHalfUp(allocation.amountBaseNio),
    }));

    const existing = await tx.payment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { tenders: true, allocations: { include: { shipment: { select: { trackingCode: true } } } }, ledgerEntries: true },
    });
    if (existing) {
      assertBranch(actor, existing.branchId);
      const same = canonicalPayload({
        branchId: existing.branchId,
        customerId: existing.customerId,
        cashSessionId: existing.cashSessionId,
        useCredit: existing.useCredit,
        creditExceptionReason: existing.creditExceptionReason,
        allocations: existing.allocations.map((allocation) => ({
          shipmentId: allocation.shipmentId,
          amountBaseNio: allocation.allocatedBaseNio,
        })),
        tenders: existing.tenders,
      }) === canonicalPayload({
        branchId: input.branchId ?? existing.branchId,
        customerId: input.customerId,
        cashSessionId: input.cashSessionId ?? null,
        useCredit: Boolean(input.useCredit),
        creditExceptionReason: normalizeReason(input.creditExceptionReason),
        allocations: normalizedAllocations,
        tenders: normalizedTenders,
      });
      if (!same) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT');
      return { payment: existing, replayed: true };
    }

    if (normalizedAllocations.some((a) => !a.amountBaseNio.gt(0))) throw new HttpError(400, 'VALIDATION_ERROR');
    if (normalizedTenders.some((t) => !t.amountOrig.gt(0))) throw new HttpError(400, 'VALIDATION_ERROR');

    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`customer-credit:${customer.id}`}))::text AS lock`;

    let session: Awaited<ReturnType<typeof tx.cashRegisterSession.findUnique>> = null;
    const usesCash = normalizedTenders.some(
      (tender) => tender.method === 'CASH_NIO' || tender.method === 'CASH_USD' || tender.method === 'CHANGE_RETURN',
    );
    if (input.cashSessionId) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${input.cashSessionId}`}))::text AS lock`;
      session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
      if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
      if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) {
        throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');
      }
    } else if (usesCash) {
      throw new HttpError(422, 'CASH_SESSION_REQUIRED');
    }

    const branchId = input.branchId ?? session?.branchId ?? actor.branchId;
    assertBranch(actor, branchId);
    if (session && session.branchId !== branchId) throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');

    const shipmentIds = normalizedAllocations.map((a) => a.shipmentId);
    if (new Set(shipmentIds).size !== shipmentIds.length) throw new HttpError(422, 'DUPLICATE_ALLOCATION');
    for (const shipmentId of [...shipmentIds].sort()) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`shipment-payment:${shipmentId}`}))::text AS lock`;
    }
    const shipments = await tx.shipment.findMany({ where: { id: { in: shipmentIds } } });
    if (shipments.length !== shipmentIds.length) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');
    const shipmentMap = new Map(shipments.map((shipment) => [shipment.id, shipment]));
    const hasCodAllocation = normalizedAllocations.some((a) => shipmentMap.get(a.shipmentId)!.paymentMode === 'COD');
    if (hasCodAllocation && input.useCredit) {
      throw new HttpError(422, 'COD_CREDIT_NOT_ALLOWED');
    }
    interface CodCalc {
      freightOutstanding: ReturnType<typeof toDecimal>;
      codOutstanding: ReturnType<typeof toDecimal>;
      taxPortion: ReturnType<typeof toDecimal>;
      netFreight: ReturnType<typeof toDecimal>;
    }
    const codCalc = new Map<string, CodCalc>();
    for (const allocation of normalizedAllocations) {
      const shipment = shipmentMap.get(allocation.shipmentId)!;
      if (shipment.customerId !== customer.id) throw new HttpError(422, 'MIXED_CUSTOMER_BATCH');
      if (shipment.status === 'ANULADO' || shipment.status === 'ABANDONADO') {
        throw new HttpError(422, 'SHIPMENT_ALREADY_CANCELLED');
      }
      if (shipment.branchId !== branchId) throw new HttpError(422, 'SHIPMENT_BRANCH_MISMATCH');
      if (shipment.paymentMode === 'COD') {
        const codAmountNio = toDecimal(shipment.codAmountNio);
        if (codAmountNio.lte(0)) throw new HttpError(422, 'COD_NOT_APPLICABLE');
        const freightOutstanding = roundHalfUp(toDecimal(shipment.totalBaseNio).minus(shipment.paidBaseNio));
        const codOutstanding = roundHalfUp(codAmountNio.minus(shipment.codCollectedNio));
        const codDue = roundHalfUp(freightOutstanding.plus(codOutstanding));
        if (!allocation.amountBaseNio.eq(codDue)) throw new HttpError(422, 'COD_FULL_PAYMENT_REQUIRED');
        const taxNio =
          shipment.currency === 'USD'
            ? roundHalfUp(toDecimal(shipment.taxOriginal).mul(shipment.exchangeRateUsed))
            : roundHalfUp(toDecimal(shipment.taxOriginal));
        const totalBase = toDecimal(shipment.totalBaseNio);
        const paidBefore = toDecimal(shipment.paidBaseNio);
        const taxPortion = totalBase.gt(0)
          ? roundHalfUp(taxNio.mul(paidBefore.plus(freightOutstanding)).div(totalBase)).minus(
              roundHalfUp(taxNio.mul(paidBefore).div(totalBase)),
            )
          : toDecimal(0);
        const netFreight = roundHalfUp(freightOutstanding.minus(taxPortion));
        codCalc.set(shipment.id, { freightOutstanding, codOutstanding, taxPortion, netFreight });
      } else {
        const outstanding = roundHalfUp(toDecimal(shipment.totalBaseNio).minus(shipment.paidBaseNio));
        if (allocation.amountBaseNio.gt(outstanding)) throw new HttpError(422, 'ALLOCATION_EXCEEDS_BALANCE');
      }
    }

    for (const tender of normalizedTenders) {
      const expectedCurrency =
        tender.method === 'CASH_NIO' || tender.method === 'TRANSFER_NIO'
          ? 'NIO'
          : tender.method === 'CASH_USD' || tender.method === 'TRANSFER_USD'
            ? 'USD'
            : null;
      if (expectedCurrency && tender.currency !== expectedCurrency) throw new HttpError(422, 'INVALID_TENDER');
      if (
        (tender.method === 'TRANSFER_NIO' || tender.method === 'TRANSFER_USD' || tender.method === 'CARD_POS') &&
        !tender.referenceCode
      ) {
        throw new HttpError(422, 'INVALID_TENDER');
      }
    }
    if (normalizedTenders.length === 0 && !input.useCredit) throw new HttpError(422, 'INVALID_TENDER');

    const rate = await resolveRate(tx);
    const preparedTenders = normalizedTenders.map((tender) => {
      const exchangeRate = tender.currency === 'USD' ? rate : toDecimal(1);
      const amountBaseNio = roundHalfUp(tender.amountOrig.mul(exchangeRate));
      return { ...tender, exchangeRate, amountBaseNio };
    });

    for (const currency of ['NIO', 'USD'] as const) {
      const received = preparedTenders
        .filter((t) => t.method === (currency === 'NIO' ? 'CASH_NIO' : 'CASH_USD') && t.currency === currency)
        .reduce((sum, t) => sum.plus(t.amountOrig), toDecimal(0));
      const change = preparedTenders
        .filter((t) => t.method === 'CHANGE_RETURN' && t.currency === currency)
        .reduce((sum, t) => sum.plus(t.amountOrig), toDecimal(0));
      if (change.gt(received)) throw new HttpError(422, 'INVALID_TENDER');
    }

    const netTenderedNio = roundHalfUp(
      preparedTenders
        .filter((t) => t.method !== 'CHANGE_RETURN')
        .reduce((sum, t) => sum.plus(t.amountBaseNio), toDecimal(0))
        .minus(
          preparedTenders
            .filter((t) => t.method === 'CHANGE_RETURN')
            .reduce((sum, t) => sum.plus(t.amountBaseNio), toDecimal(0)),
        ),
    );
    const totalApplied = roundHalfUp(
      normalizedAllocations.reduce((sum, a) => sum.plus(a.amountBaseNio), toDecimal(0)),
    );
    if (!totalApplied.gt(0)) throw new HttpError(400, 'VALIDATION_ERROR');

    const today = dateOnlyToUtcDate(nicaraguaToday());
    const todayString = formatDateOnly(today);
    const hasUsdTender = preparedTenders.some((tender) => tender.currency === 'USD' && tender.method !== 'CHANGE_RETURN');
    let creditPortion = toDecimal(0);
    let fxGain = toDecimal(0);
    let fxLoss = toDecimal(0);
    let creditExceptionApproved = false;

    const netOrigByCurrency = (currency: Currency) =>
      preparedTenders
        .filter((tender) => tender.currency === currency && tender.method !== 'CHANGE_RETURN')
        .reduce((sum, tender) => sum.plus(tender.amountOrig), toDecimal(0))
        .minus(
          preparedTenders
            .filter((tender) => tender.currency === currency && tender.method === 'CHANGE_RETURN')
            .reduce((sum, tender) => sum.plus(tender.amountOrig), toDecimal(0)),
        );
    const netNioCash = preparedTenders
      .filter((tender) => tender.currency === 'NIO' && tender.method !== 'CHANGE_RETURN')
      .reduce((sum, tender) => sum.plus(tender.amountBaseNio), toDecimal(0))
      .minus(
        preparedTenders
          .filter((tender) => tender.currency === 'NIO' && tender.method === 'CHANGE_RETURN')
          .reduce((sum, tender) => sum.plus(tender.amountBaseNio), toDecimal(0)),
      );
    const netUsdOrig = netOrigByCurrency('USD');

    let usdPrincipalTotal = toDecimal(0);
    let usdHistoricalTotal = toDecimal(0);
    for (const allocation of normalizedAllocations) {
      const shipment = shipmentMap.get(allocation.shipmentId)!;
      if (shipment.currency === 'USD') {
        usdHistoricalTotal = usdHistoricalTotal.plus(allocation.amountBaseNio);
        usdPrincipalTotal = usdPrincipalTotal.plus(allocation.amountBaseNio.div(toDecimal(shipment.exchangeRateUsed)));
      }
    }
    const usdAppliedToPrincipal = minDecimal(netUsdOrig, usdPrincipalTotal);
    const weightedHistoricalRate = usdPrincipalTotal.gt(0)
      ? usdHistoricalTotal.div(usdPrincipalTotal)
      : toDecimal(0);
    const usdHistoricalSettled = roundHalfUp(usdAppliedToPrincipal.mul(weightedHistoricalRate));
    const usdCashPrincipal = roundHalfUp(usdAppliedToPrincipal.mul(rate));
    const usdExcessBase = roundHalfUp(netUsdOrig.minus(usdAppliedToPrincipal).mul(rate));
    const fxResult = usdCashPrincipal.minus(usdHistoricalSettled);
    if (fxResult.gt(0)) fxGain = fxResult;
    else if (fxResult.lt(0)) fxLoss = fxResult.abs();

    const expectedCashApplied = roundHalfUp(usdHistoricalSettled.plus(usdExcessBase).plus(netNioCash));
    const difference = totalApplied.minus(expectedCashApplied);

    if (difference.gt(0)) {
      if (input.useCredit) {
        if (!customer.creditEnabled) throw new HttpError(422, 'CREDIT_NOT_ENABLED');
        const existingOpenDebt = await tx.customerLedgerEntry.findFirst({
          where: {
            customerId: customer.id,
            shipmentId: { in: shipmentIds },
            status: { in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
            balanceNio: { gt: 0 },
          },
          select: { id: true },
        });
        if (existingOpenDebt) throw new HttpError(422, 'CREDIT_ON_EXISTING_BALANCE');
        const reason = input.creditExceptionReason?.trim() ?? '';
        if (reason && actor.role !== 'ADMIN') throw new HttpError(422, 'CREDIT_EXCEPTION_FORBIDDEN');
        const overdue = await tx.customerLedgerEntry.findFirst({
          where: {
            customerId: customer.id,
            balanceNio: { gt: 0 },
            status: { in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
            dueDate: { lt: today },
          },
          select: { id: true },
        });
        if (overdue) {
          if (actor.role !== 'ADMIN' || !reason || reason.length < 5) {
            throw new HttpError(422, 'OVERDUE_CREDIT_BLOCKED');
          }
          creditExceptionApproved = true;
        }
        const currentBalance = await tx.customerLedgerEntry.aggregate({
          where: {
            customerId: customer.id,
            status: { in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
            balanceNio: { gt: 0 },
          },
          _sum: { balanceNio: true },
        });
        const available = roundHalfUp(
          toDecimal(customer.creditLimitNio).minus(currentBalance._sum.balanceNio ?? toDecimal(0)),
        );
        if (difference.gt(available)) throw new HttpError(422, 'CREDIT_LIMIT_EXCEEDED');
        creditPortion = difference;
      } else if (hasUsdTender && usdPrincipalTotal.gt(0)) {
        throw new HttpError(422, 'UNDERPAYMENT_FX');
      } else {
        throw new HttpError(422, 'INSUFFICIENT_TENDER');
      }
    } else if (difference.lt(0)) {
      throw new HttpError(422, 'OVERPAYMENT');
    }

    const paidAppliedTotal = totalApplied.minus(creditPortion);

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('payment-receipt'))::text AS lock`;
    const periodPrefix = todayString.slice(0, 7).replace('-', '');
    let sequence = (await tx.payment.count()) + 1;
    let receiptNumber = `REC-${periodPrefix}-${String(sequence).padStart(6, '0')}`;
    while (await tx.payment.findUnique({ where: { receiptNumber }, select: { id: true } })) {
      sequence += 1;
      receiptNumber = `REC-${periodPrefix}-${String(sequence).padStart(6, '0')}`;
    }

    const payment = await tx.payment.create({
      data: {
        receiptNumber,
        idempotencyKey: input.idempotencyKey,
        branchId,
        cashSessionId: session?.id ?? null,
        customerId: customer.id,
        exchangeRate: rate.toFixed(4),
        totalAppliedNio: totalApplied.toFixed(2),
        useCredit: Boolean(input.useCredit),
        creditExceptionReason: normalizeReason(input.creditExceptionReason),
        receivedById: actor.userId,
        tenders: {
          create: preparedTenders.map((tender) => ({
            method: tender.method,
            currency: tender.currency,
            amountOrig: tender.amountOrig.toFixed(2),
            exchangeRate: tender.exchangeRate.toFixed(4),
            amountBaseNio: tender.amountBaseNio.toFixed(2),
            referenceCode: tender.referenceCode,
          })),
        },
        allocations: {
          create: normalizedAllocations.map((allocation) => ({
            shipmentId: allocation.shipmentId,
            allocatedBaseNio: allocation.amountBaseNio.toFixed(2),
          })),
        },
      },
    });

    let paidBudget = paidAppliedTotal;
    let earliestDueDate: Date | null = null;
    const creditDueDate = addCalendarDays(today, 30);

    for (const allocation of normalizedAllocations) {
      const shipment = shipmentMap.get(allocation.shipmentId)!;
      const paidPart = paidBudget.gt(0)
        ? roundHalfUp(minDecimal(paidBudget, allocation.amountBaseNio))
        : toDecimal(0);
      paidBudget = paidBudget.minus(paidPart);
      const creditPart = roundHalfUp(allocation.amountBaseNio.minus(paidPart));

      if (shipment.paymentMode === 'COD') {
        await tx.shipment.update({
          where: { id: shipment.id },
          data: {
            paidBaseNio: shipment.totalBaseNio.toFixed(2),
            codCollectedNio: shipment.codAmountNio.toFixed(2),
            version: { increment: 1 },
          },
        });
        continue;
      }

      if (paidPart.gt(0) && creditPart.gt(0)) {
        await tx.shipment.update({
          where: { id: shipment.id },
          data: { paidBaseNio: { increment: paidPart.toFixed(2) }, version: { increment: 1 } },
        });
      } else if (paidPart.gt(0)) {
        let remaining = paidPart;
        const openEntries = await tx.customerLedgerEntry.findMany({
          where: {
            customerId: customer.id,
            status: { in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
            balanceNio: { gt: 0 },
          },
          orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        });
        for (const entry of openEntries) {
          if (!remaining.gt(0)) break;
          const applied = roundHalfUp(minDecimal(remaining, toDecimal(entry.balanceNio)));
          if (!applied.gt(0)) continue;
          const nextPaid = roundHalfUp(toDecimal(entry.paidBaseNio).plus(applied));
          const nextBalance = roundHalfUp(toDecimal(entry.balanceNio).minus(applied));
          const nextStatus = nextBalance.isZero()
            ? 'PAID'
            : nextBalance.gt(0) && entry.dueDate && formatDateOnly(entry.dueDate) < todayString
              ? 'OVERDUE'
              : 'PARTIAL';
          await tx.customerLedgerEntry.update({
            where: { id: entry.id },
            data: {
              paidBaseNio: nextPaid.toFixed(2),
              balanceNio: nextBalance.toFixed(2),
              status: nextStatus,
            },
          });
          if (entry.shipmentId) {
            await tx.shipment.update({
              where: { id: entry.shipmentId },
              data: { paidBaseNio: { increment: applied.toFixed(2) }, version: { increment: 1 } },
            });
          } else {
            await tx.shipment.update({
              where: { id: shipment.id },
              data: { paidBaseNio: { increment: applied.toFixed(2) }, version: { increment: 1 } },
            });
          }
          remaining = remaining.minus(applied);
        }
        if (remaining.gt(0)) {
          await tx.shipment.update({
            where: { id: shipment.id },
            data: { paidBaseNio: { increment: remaining.toFixed(2) }, version: { increment: 1 } },
          });
        }
      }

      if (creditPart.gt(0)) {
        const dueDate = shipment.deliveredAt
          ? addCalendarDays(dateOnlyToUtcDate(formatDateOnly(shipment.deliveredAt)), 30)
          : creditDueDate;
        if (!earliestDueDate || dueDate < earliestDueDate) earliestDueDate = dueDate;
        await tx.customerLedgerEntry.create({
          data: {
            customerId: customer.id,
            branchId,
            shipmentId: shipment.id,
            paymentId: payment.id,
            entryType: 'CREDIT_SALE',
            description: `Saldo a credito ${payment.receiptNumber} guia ${shipment.trackingCode}`,
            dueDate,
            amountBaseNio: creditPart.toFixed(2),
            paidBaseNio: '0.00',
            balanceNio: creditPart.toFixed(2),
            status: 'OPEN',
          },
        });
      }
    }

    const lines: Array<Record<string, unknown>> = [];
    for (const tender of preparedTenders) {
      if (tender.method === 'CHANGE_RETURN') {
        lines.push({
          accountCode: CASH_ACCOUNTS[tender.currency as 'NIO' | 'USD'],
          debitBase: '0.00',
          creditBase: tender.amountBaseNio.toFixed(2),
          currency: tender.currency,
          amountOriginal: tender.amountOrig.toFixed(2),
          exchangeRate: tender.exchangeRate.toFixed(4),
          memo: `Vuelto ${payment.receiptNumber}`,
        });
      } else {
        lines.push({
          accountCode: tenderDebitAccount(tender.method, tender.currency),
          debitBase: tender.amountBaseNio.toFixed(2),
          creditBase: '0.00',
          currency: tender.currency,
          amountOriginal: tender.amountOrig.toFixed(2),
          exchangeRate: tender.exchangeRate.toFixed(4),
          memo: `${tender.method} ${tender.referenceCode ?? payment.receiptNumber}`,
        });
      }
    }
    if (fxLoss.gt(0)) {
      lines.push({
        accountCode: '5301.01',
        debitBase: fxLoss.toFixed(2),
        creditBase: '0.00',
        currency: 'NIO',
        amountOriginal: fxLoss.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Perdida diferencial cambiario ${payment.receiptNumber}`,
      });
    }
    if (fxGain.gt(0)) {
      lines.push({
        accountCode: '4201.01',
        debitBase: '0.00',
        creditBase: fxGain.toFixed(2),
        currency: 'NIO',
        amountOriginal: fxGain.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Ganancia diferencial cambiario ${payment.receiptNumber}`,
      });
    }
    let codAppliedTotal = toDecimal(0);
    for (const calc of codCalc.values()) {
      codAppliedTotal = codAppliedTotal.plus(calc.freightOutstanding).plus(calc.codOutstanding);
    }
    const cxcCredit = roundHalfUp(paidAppliedTotal.minus(codAppliedTotal));
    if (cxcCredit.gt(0)) {
      lines.push({
        accountCode: '1103.01',
        debitBase: '0.00',
        creditBase: cxcCredit.toFixed(2),
        currency: 'NIO',
        amountOriginal: cxcCredit.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Cobro ${payment.receiptNumber} cliente ${customer.code}`,
      });
    }
    for (const calc of codCalc.values()) {
      if (calc.netFreight.gt(0)) {
        lines.push({
          accountCode: '4101.02',
          debitBase: '0.00',
          creditBase: calc.netFreight.toFixed(2),
          currency: 'NIO',
          amountOriginal: calc.netFreight.toFixed(2),
          exchangeRate: '1.0000',
          memo: `Flete COD ${payment.receiptNumber}`,
        });
      }
      if (calc.taxPortion.gt(0)) {
        lines.push({
          accountCode: '2102.01',
          debitBase: '0.00',
          creditBase: calc.taxPortion.toFixed(2),
          currency: 'NIO',
          amountOriginal: calc.taxPortion.toFixed(2),
          exchangeRate: '1.0000',
          memo: `IVA flete COD ${payment.receiptNumber}`,
        });
      }
      if (calc.codOutstanding.gt(0)) {
        lines.push({
          accountCode: '2103.01',
          debitBase: '0.00',
          creditBase: calc.codOutstanding.toFixed(2),
          currency: 'NIO',
          amountOriginal: calc.codOutstanding.toFixed(2),
          exchangeRate: '1.0000',
          memo: `Mercadería COD ${payment.receiptNumber}`,
        });
      }
    }

    const entry =
      lines.length >= 2
        ? await postJournalEntryInTransaction(tx, {
            entryDate: todayString,
            branchId,
            sourceModule: 'PAYMENT',
            sourceId: payment.id,
            description: `Cobro ${payment.receiptNumber} cliente ${customer.code}`,
            createdById: actor.userId,
            lines: lines as never,
          })
        : null;
    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: { journalEntryId: entry?.id ?? null, dueDate: earliestDueDate },
      include: { tenders: true, allocations: { include: { shipment: { select: { trackingCode: true } } } }, ledgerEntries: true },
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'PAYMENT_CREATED',
      entityType: 'Payment',
      entityId: payment.id,
      metadata: {
        receiptNumber,
        branchId,
        cashSessionId: session?.id ?? null,
        customerId: customer.id,
        totalAppliedNio: totalApplied.toFixed(2),
        netTenderedNio: netTenderedNio.toFixed(2),
        creditAmountNio: creditPortion.toFixed(2),
        fxGain: fxGain.toFixed(2),
        fxLoss: fxLoss.toFixed(2),
        journalEntryId: entry?.id ?? null,
      },
      ipAddress,
    });
    if (creditExceptionApproved) {
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'CREDIT_EXCEPTION_APPROVED',
        entityType: 'Payment',
        entityId: payment.id,
        metadata: { customerId: customer.id, reason: input.creditExceptionReason?.trim() },
        ipAddress,
      });
    }

    return { payment: updatedPayment, replayed: false };
  });
}

