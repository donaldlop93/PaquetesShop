import type { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { formatDateOnly } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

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
