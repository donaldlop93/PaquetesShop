import type { Currency, Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { dateOnlyToUtcDate, formatDateOnly, isDateOnlyString } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { resolveExchangeRate } from './exchange-rate.service.js';
import { PAYMENT_ACCOUNTS } from './payment-accounts.js';

type DecimalLike = { toFixed: (digits: number) => string };

export type PayableStatus = 'OPEN' | 'PARTIAL' | 'PAID';
export type PayableStatusFilter = 'OPEN' | 'PAID' | 'ALL';

export interface PayableInstallmentRow {
  id: string;
  installmentNumber: number;
  dueDate: Date;
  amountOriginal: DecimalLike;
  amountBaseNio: DecimalLike;
  paidOriginal: DecimalLike;
  paidBaseNio: DecimalLike;
}

export interface PayableRow {
  id: string;
  supplierId: string;
  supplier?: { name: string } | null;
  branchId: string | null;
  invoiceNumber: string;
  currency: string;
  exchangeRate: DecimalLike;
  totalOriginal: DecimalLike;
  totalBaseNio: DecimalLike;
  paidBaseNio: DecimalLike;
  dueDate: Date;
  journalEntryId: string | null;
  createdAt: Date;
  installments?: PayableInstallmentRow[];
}

export interface PayablePaymentAllocationRow {
  id: string;
  installmentId: string;
  amountOriginal: DecimalLike;
  amountBaseNio: DecimalLike;
  installment?: { installmentNumber: number } | null;
}

export interface PayablePaymentRow {
  id: string;
  payableId: string;
  branchId: string;
  cashSessionId: string | null;
  idempotencyKey: string;
  paymentDate: Date;
  paymentAcctCode: string;
  currency: string;
  exchangeRate: DecimalLike;
  amountOriginal: DecimalLike;
  amountBaseNio: DecimalLike;
  principalBaseNio: DecimalLike;
  fxGainBaseNio: DecimalLike;
  fxLossBaseNio: DecimalLike;
  reference: string | null;
  journalEntryId: string | null;
  createdById: string;
  createdAt: Date;
  allocations?: PayablePaymentAllocationRow[];
}

export interface ListPayablesInput {
  branchId?: string;
  supplierId?: string;
  status?: PayableStatusFilter;
  page: number;
  limit: number;
}

function roundMoney(value: DecimalLike) {
  return roundHalfUp(value.toFixed(2));
}

export function serializePayable(payable: PayableRow) {
  const totalBase = roundMoney(payable.totalBaseNio);
  const paidBase = roundMoney(payable.paidBaseNio);
  const balanceBase = roundHalfUp(totalBase.minus(paidBase));
  const status: PayableStatus = balanceBase.lte(0) ? 'PAID' : paidBase.gt(0) ? 'PARTIAL' : 'OPEN';

  const installments = [...(payable.installments ?? [])]
    .sort(
      (a, b) =>
        a.dueDate.getTime() - b.dueDate.getTime() || a.installmentNumber - b.installmentNumber,
    )
    .map((installment) => {
      const amountBase = roundMoney(installment.amountBaseNio);
      const installmentPaidBase = roundMoney(installment.paidBaseNio);
      return {
        id: installment.id,
        installmentNumber: installment.installmentNumber,
        dueDate: formatDateOnly(installment.dueDate),
        amountOriginal: installment.amountOriginal.toFixed(2),
        amountBaseNio: amountBase.toFixed(2),
        paidOriginal: installment.paidOriginal.toFixed(2),
        paidBaseNio: installmentPaidBase.toFixed(2),
        balanceBaseNio: roundHalfUp(amountBase.minus(installmentPaidBase)).toFixed(2),
      };
    });

  const nextInstallment = (payable.installments ?? [])
    .filter((installment) =>
      roundMoney(installment.amountBaseNio).gt(roundMoney(installment.paidBaseNio)),
    )
    .sort(
      (a, b) =>
        a.dueDate.getTime() - b.dueDate.getTime() || a.installmentNumber - b.installmentNumber,
    )[0];
  const nextDueDate = formatDateOnly(nextInstallment ? nextInstallment.dueDate : payable.dueDate);

  return {
    id: payable.id,
    supplierId: payable.supplierId,
    supplierName: payable.supplier?.name ?? null,
    branchId: payable.branchId,
    invoiceNumber: payable.invoiceNumber,
    currency: payable.currency,
    exchangeRate: payable.exchangeRate.toFixed(4),
    totalOriginal: payable.totalOriginal.toFixed(2),
    totalBaseNio: totalBase.toFixed(2),
    paidBaseNio: paidBase.toFixed(2),
    balanceBaseNio: balanceBase.toFixed(2),
    status,
    dueDate: formatDateOnly(payable.dueDate),
    nextDueDate,
    journalEntryId: payable.journalEntryId,
    createdAt: payable.createdAt.toISOString(),
    installments,
  };
}

export function serializePayablePayment(payment: PayablePaymentRow) {
  const allocations = [...(payment.allocations ?? [])]
    .sort(
      (a, b) =>
        (a.installment?.installmentNumber ?? Number.MAX_SAFE_INTEGER) -
        (b.installment?.installmentNumber ?? Number.MAX_SAFE_INTEGER),
    )
    .map((allocation) => ({
      id: allocation.id,
      installmentId: allocation.installmentId,
      installmentNumber: allocation.installment?.installmentNumber ?? null,
      amountOriginal: allocation.amountOriginal.toFixed(2),
      amountBaseNio: allocation.amountBaseNio.toFixed(2),
    }));

  return {
    id: payment.id,
    payableId: payment.payableId,
    branchId: payment.branchId,
    cashSessionId: payment.cashSessionId,
    idempotencyKey: payment.idempotencyKey,
    paymentDate: formatDateOnly(payment.paymentDate),
    paymentAcctCode: payment.paymentAcctCode,
    currency: payment.currency,
    exchangeRate: payment.exchangeRate.toFixed(4),
    amountOriginal: payment.amountOriginal.toFixed(2),
    amountBaseNio: payment.amountBaseNio.toFixed(2),
    principalBaseNio: payment.principalBaseNio.toFixed(2),
    fxGainBaseNio: payment.fxGainBaseNio.toFixed(2),
    fxLossBaseNio: payment.fxLossBaseNio.toFixed(2),
    reference: payment.reference,
    journalEntryId: payment.journalEntryId,
    createdById: payment.createdById,
    createdAt: payment.createdAt.toISOString(),
    allocations,
  };
}

export function resolvePayableBranchFilter(actor: AuthContext, branchId?: string): string | undefined {
  if (branchId) {
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    return branchId;
  }
  if (actor.role === 'ADMIN') return undefined;
  return actor.branchId;
}

export async function listPayables(
  prisma: PrismaClient,
  actor: AuthContext,
  input: ListPayablesInput,
) {
  const branchId = resolvePayableBranchFilter(actor, input.branchId);
  const where: Prisma.PayableWhereInput = {
    ...(branchId !== undefined ? { branchId } : {}),
    ...(input.supplierId ? { supplierId: input.supplierId } : {}),
  };
  const rows = await prisma.payable.findMany({
    where,
    include: {
      supplier: { select: { name: true } },
      installments: { orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });
  const serialized = rows.map(serializePayable);
  const status = input.status ?? 'OPEN';
  const filtered =
    status === 'ALL'
      ? serialized
      : status === 'OPEN'
        ? serialized.filter((payable) => payable.status !== 'PAID')
        : serialized.filter((payable) => payable.status === 'PAID');
  const total = filtered.length;
  const start = (input.page - 1) * input.limit;
  const payables = filtered.slice(start, start + input.limit);
  return {
    payables,
    pagination: {
      page: input.page,
      limit: input.limit,
      total,
      pages: total === 0 ? 0 : Math.ceil(total / input.limit),
    },
  };
}

export async function getPayable(prisma: PrismaClient, actor: AuthContext, id: string) {
  const payable = await prisma.payable.findUnique({
    where: { id },
    include: {
      supplier: { select: { name: true } },
      installments: { orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] },
      payments: {
        include: {
          allocations: {
            include: { installment: { select: { installmentNumber: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!payable) throw new HttpError(404, 'PAYABLE_NOT_FOUND');
  if (
    actor.role !== 'ADMIN' &&
    (!payable.branchId || !actor.branchIds.includes(payable.branchId))
  ) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  return {
    payable: serializePayable(payable),
    payments: payable.payments.map(serializePayablePayment),
  };
}

export interface CreatePayablePaymentInput {
  idempotencyKey: string;
  paymentDate: string;
  paymentAcctCode: string;
  cashSessionId?: string | null;
  amountOriginal: string;
  reference?: string | null;
}

const CXP_PAYMENT_ACCOUNT = '2101.01';

function minDecimal<T extends { lte(other: T): boolean }>(a: T, b: T): T {
  return a.lte(b) ? a : b;
}

function canonicalPaymentPayload(input: {
  payableId: string;
  paymentDate: string;
  paymentAcctCode: string;
  cashSessionId: string | null;
  amountOriginal: string;
  reference: string | null;
}) {
  return JSON.stringify({
    payableId: input.payableId,
    paymentDate: input.paymentDate,
    paymentAcctCode: input.paymentAcctCode,
    cashSessionId: input.cashSessionId,
    amountOriginal: roundHalfUp(input.amountOriginal).toFixed(2),
    reference: input.reference,
  });
}

export async function createPayablePayment(
  prisma: PrismaClient,
  payableId: string,
  input: CreatePayablePaymentInput,
  actor: AuthContext,
  ipAddress?: string | null,
): Promise<{ payment: PayablePaymentRow; replayed: boolean }> {
  if (!isDateOnlyString(input.paymentDate)) throw new HttpError(422, 'INVALID_PAYMENT_DATE');
  const paymentDate = dateOnlyToUtcDate(input.paymentDate);

  const account = PAYMENT_ACCOUNTS[input.paymentAcctCode];
  if (!account || input.paymentAcctCode === CXP_PAYMENT_ACCOUNT) {
    throw new HttpError(422, 'INVALID_PAYMENT_ACCOUNT');
  }
  if (actor.role === 'CAJERO' && !account.cash) {
    throw new HttpError(403, 'FORBIDDEN_ACCOUNT');
  }

  const amountOriginal = roundHalfUp(input.amountOriginal);
  if (!amountOriginal.gt(0)) throw new HttpError(422, 'INVALID_PAYMENT_AMOUNT');
  const reference = input.reference?.trim() || null;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payable-payment:${input.idempotencyKey}`}))::text AS lock`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`payable:${payableId}`}))::text AS lock`;

    const existing = await tx.payablePayment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: {
        allocations: { include: { installment: { select: { installmentNumber: true } } } },
      },
    });
    if (existing) {
      if (
        actor.role !== 'ADMIN' &&
        (!existing.branchId || !actor.branchIds.includes(existing.branchId))
      ) {
        throw new HttpError(403, 'BRANCH_FORBIDDEN');
      }
      const same =
        canonicalPaymentPayload({
          payableId: existing.payableId,
          paymentDate: formatDateOnly(existing.paymentDate),
          paymentAcctCode: existing.paymentAcctCode,
          cashSessionId: existing.cashSessionId,
          amountOriginal: existing.amountOriginal.toFixed(2),
          reference: existing.reference,
        }) ===
        canonicalPaymentPayload({
          payableId,
          paymentDate: input.paymentDate,
          paymentAcctCode: input.paymentAcctCode,
          cashSessionId: input.cashSessionId ?? null,
          amountOriginal: amountOriginal.toFixed(2),
          reference,
        });
      if (!same) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT');
      if (existing.currency !== account.currency) {
        throw new HttpError(422, 'PAYMENT_CURRENCY_MISMATCH');
      }
      return { payment: existing, replayed: true };
    }

    const payable = await tx.payable.findUnique({
      where: { id: payableId },
      include: {
        supplier: { select: { name: true } },
        installments: { orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] },
      },
    });
    if (!payable) throw new HttpError(404, 'PAYABLE_NOT_FOUND');
    if (!payable.branchId) throw new HttpError(422, 'PAYABLE_BRANCH_REQUIRED');
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(payable.branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    const branch = await tx.branch.findUnique({ where: { id: payable.branchId } });
    if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');
    if (payable.installments.length === 0) throw new HttpError(422, 'PAYABLE_WITHOUT_INSTALLMENTS');

    if (account.currency !== payable.currency) {
      throw new HttpError(422, 'PAYMENT_CURRENCY_MISMATCH');
    }

    let session: Awaited<ReturnType<typeof tx.cashRegisterSession.findUnique>> = null;
    if (account.cash) {
      if (!input.cashSessionId) throw new HttpError(422, 'CASH_SESSION_REQUIRED');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${input.cashSessionId}`}))::text AS lock`;
      session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
      if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
      if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) {
        throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');
      }
      if (session.branchId !== payable.branchId) {
        throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
      }
    } else if (input.cashSessionId) {
      throw new HttpError(422, 'CASH_SESSION_NOT_APPLICABLE');
    }

    const outstandingOriginal = roundHalfUp(
      payable.installments.reduce(
        (sum, installment) =>
          sum.plus(roundHalfUp(toDecimal(installment.amountOriginal).minus(installment.paidOriginal))),
        toDecimal(0),
      ),
    );
    if (amountOriginal.gt(outstandingOriginal)) {
      throw new HttpError(422, 'PAYMENT_EXCEEDS_BALANCE');
    }

    let rate = toDecimal(1);
    if (payable.currency === 'USD') {
      const resolved = await resolveExchangeRate(tx as unknown as PrismaClient, input.paymentDate);
      rate = toDecimal(resolved.exchangeRate.officialRate);
    }
    const amountBaseNio = roundHalfUp(amountOriginal.mul(rate));

    let remaining = amountOriginal;
    let principalBaseNio = toDecimal(0);
    const allocations: Array<{ installmentId: string; amountOriginal: string; amountBaseNio: string }> = [];

    for (const installment of payable.installments) {
      if (remaining.lte(0)) break;
      const remOrig = roundHalfUp(toDecimal(installment.amountOriginal).minus(installment.paidOriginal));
      if (remOrig.lte(0)) continue;
      const remBase = roundHalfUp(toDecimal(installment.amountBaseNio).minus(installment.paidBaseNio));
      const allocOrig = remaining.lt(remOrig) ? remaining : remOrig;
      const allocBase = allocOrig.eq(remOrig)
        ? remBase
        : minDecimal(roundHalfUp(allocOrig.mul(toDecimal(payable.exchangeRate))), remBase);
      allocations.push({
        installmentId: installment.id,
        amountOriginal: allocOrig.toFixed(2),
        amountBaseNio: allocBase.toFixed(2),
      });
      principalBaseNio = principalBaseNio.plus(allocBase);
      remaining = remaining.minus(allocOrig);
    }

    const diff = amountBaseNio.minus(principalBaseNio);
    const fxLossBaseNio = diff.gt(0) ? diff : toDecimal(0);
    const fxGainBaseNio = diff.lt(0) ? diff.abs() : toDecimal(0);

    const nextPaidBase = roundHalfUp(toDecimal(payable.paidBaseNio).plus(principalBaseNio));
    if (nextPaidBase.gt(toDecimal(payable.totalBaseNio))) {
      throw new HttpError(422, 'PAYMENT_EXCEEDS_BALANCE');
    }

    const payment = await tx.payablePayment.create({
      data: {
        payableId,
        branchId: payable.branchId,
        cashSessionId: session?.id ?? null,
        idempotencyKey: input.idempotencyKey,
        paymentDate,
        paymentAcctCode: input.paymentAcctCode,
        currency: payable.currency as Currency,
        exchangeRate: rate.toFixed(4),
        amountOriginal: amountOriginal.toFixed(2),
        amountBaseNio: amountBaseNio.toFixed(2),
        principalBaseNio: principalBaseNio.toFixed(2),
        fxGainBaseNio: fxGainBaseNio.toFixed(2),
        fxLossBaseNio: fxLossBaseNio.toFixed(2),
        reference,
        createdById: actor.userId,
        allocations: {
          create: allocations.map((allocation) => ({
            installmentId: allocation.installmentId,
            amountOriginal: allocation.amountOriginal,
            amountBaseNio: allocation.amountBaseNio,
          })),
        },
      },
      include: {
        allocations: { include: { installment: { select: { installmentNumber: true } } } },
      },
    });

    for (const allocation of allocations) {
      await tx.payableInstallment.update({
        where: { id: allocation.installmentId },
        data: {
          paidOriginal: { increment: allocation.amountOriginal },
          paidBaseNio: { increment: allocation.amountBaseNio },
        },
      });
    }

    await tx.payable.update({
      where: { id: payableId },
      data: { paidBaseNio: { increment: principalBaseNio.toFixed(2) } },
    });

    const lines: Array<Record<string, unknown>> = [
      {
        accountCode: CXP_PAYMENT_ACCOUNT,
        debitBase: principalBaseNio.toFixed(2),
        currency: 'NIO',
        amountOriginal: principalBaseNio.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Pago CxP factura ${payable.invoiceNumber}`,
      },
      {
        accountCode: input.paymentAcctCode,
        creditBase: amountBaseNio.toFixed(2),
        currency: payable.currency,
        amountOriginal: amountOriginal.toFixed(2),
        exchangeRate: rate.toFixed(4),
        memo: `Pago CxP factura ${payable.invoiceNumber}`,
      },
    ];
    if (fxLossBaseNio.gt(0)) {
      lines.push({
        accountCode: '5301.01',
        debitBase: fxLossBaseNio.toFixed(2),
        currency: 'NIO',
        amountOriginal: fxLossBaseNio.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Perdida diferencial cambiario ${payable.invoiceNumber}`,
      });
    }
    if (fxGainBaseNio.gt(0)) {
      lines.push({
        accountCode: '4201.01',
        creditBase: fxGainBaseNio.toFixed(2),
        currency: 'NIO',
        amountOriginal: fxGainBaseNio.toFixed(2),
        exchangeRate: '1.0000',
        memo: `Ganancia diferencial cambiario ${payable.invoiceNumber}`,
      });
    }

    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: input.paymentDate,
      branchId: payable.branchId,
      sourceModule: 'PAYABLE_PAYMENT',
      sourceId: payment.id,
      description: `Pago CxP factura ${payable.invoiceNumber}`.slice(0, 300),
      createdById: actor.userId,
      lines: lines as never,
    });

    const updated = await tx.payablePayment.update({
      where: { id: payment.id },
      data: { journalEntryId: entry.id },
      include: {
        allocations: { include: { installment: { select: { installmentNumber: true } } } },
      },
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'PAYABLE_PAYMENT_CREATED',
      entityType: 'PayablePayment',
      entityId: payment.id,
      metadata: {
        payableId,
        supplierId: payable.supplierId,
        invoiceNumber: payable.invoiceNumber,
        paymentAcctCode: input.paymentAcctCode,
        amountOriginal: amountOriginal.toFixed(2),
        principalBaseNio: principalBaseNio.toFixed(2),
        fxGainBaseNio: fxGainBaseNio.toFixed(2),
        fxLossBaseNio: fxLossBaseNio.toFixed(2),
        journalEntryId: entry.id,
      },
      ipAddress: ipAddress ?? null,
    });

    return { payment: updated, replayed: false };
  });
}
