import { Prisma, type Currency, type PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { dateOnlyToUtcDate, formatDateOnly, isDateOnlyString } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { resolveExchangeRate } from './exchange-rate.service.js';
import { PAYMENT_ACCOUNTS } from './payment-accounts.js';

const RECEIPT_PATTERN = /^\/api\/v1\/uploads\/[0-9a-f-]{36}\.(jpg|webp)$/;
const CXP_PAYMENT_ACCOUNT = '2101.01';

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export interface CreateExpensePayableInput {
  supplierId: string;
  invoiceNumber: string;
  installments: Array<{ dueDate: string; amountOriginal: string }>;
}

export interface CreateExpenseInput {
  branchId?: string;
  cashSessionId?: string | null;
  expenseDate: string;
  category: string;
  expenseAcctCode: string;
  paymentAcctCode: string;
  description: string;
  currency: Currency;
  amountOriginal: string;
  receiptImageUrl?: string | null;
  payable?: CreateExpensePayableInput;
}

export interface ListExpensesInput {
  branchId?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

type ExpenseWithSession = {
  id: string;
  branchId: string;
  cashSessionId: string | null;
  expenseDate: Date;
  category: string;
  expenseAcctCode: string;
  paymentAcctCode: string;
  description: string;
  currency: string;
  exchangeRate: { toFixed: (digits: number) => string };
  amountOriginal: { toFixed: (digits: number) => string };
  amountBaseNio: { toFixed: (digits: number) => string };
  receiptImageUrl: string | null;
  journalEntryId: string | null;
  payableId: string | null;
  createdById: string;
  createdAt: Date;
};

export function serializeExpense(expense: ExpenseWithSession) {
  return {
    id: expense.id,
    branchId: expense.branchId,
    cashSessionId: expense.cashSessionId,
    expenseDate: formatDateOnly(expense.expenseDate),
    category: expense.category,
    expenseAcctCode: expense.expenseAcctCode,
    paymentAcctCode: expense.paymentAcctCode,
    description: expense.description,
    currency: expense.currency,
    exchangeRate: expense.exchangeRate.toFixed(4),
    amountOriginal: expense.amountOriginal.toFixed(2),
    amountBaseNio: expense.amountBaseNio.toFixed(2),
    receiptImageUrl: expense.receiptImageUrl,
    journalEntryId: expense.journalEntryId,
    payableId: expense.payableId ?? null,
    createdById: expense.createdById,
    createdAt: expense.createdAt.toISOString(),
  };
}

export async function createExpense(
  prisma: PrismaClient,
  input: CreateExpenseInput,
  actor: AuthContext,
  ipAddress?: string | null,
) {
  if (!isDateOnlyString(input.expenseDate)) throw new HttpError(422, 'INVALID_EXPENSE_DATE');
  const expenseDate = dateOnlyToUtcDate(input.expenseDate);
  const payment = PAYMENT_ACCOUNTS[input.paymentAcctCode];
  if (!payment) throw new HttpError(422, 'INVALID_PAYMENT_ACCOUNT');
  if (input.paymentAcctCode === CXP_PAYMENT_ACCOUNT && !input.payable) {
    throw new HttpError(422, 'PAYABLE_DETAILS_REQUIRED');
  }
  if (input.paymentAcctCode !== CXP_PAYMENT_ACCOUNT && input.payable) {
    throw new HttpError(422, 'PAYABLE_NOT_APPLICABLE');
  }
  if (payment.currency && payment.currency !== input.currency) {
    throw new HttpError(422, 'PAYMENT_CURRENCY_MISMATCH');
  }
  if (input.receiptImageUrl && !RECEIPT_PATTERN.test(input.receiptImageUrl)) {
    throw new HttpError(422, 'INVALID_RECEIPT_IMAGE');
  }
  if (payment.cash && !input.cashSessionId) throw new HttpError(422, 'CASH_SESSION_REQUIRED');
  if (!payment.cash && input.cashSessionId) throw new HttpError(422, 'CASH_SESSION_NOT_APPLICABLE');

  return prisma.$transaction(async (tx) => {
    let session = null;
    if (input.cashSessionId) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${input.cashSessionId}`}))::text AS lock`;
      session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
      if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
      if (actor.role !== 'ADMIN' && session.cashierUserId !== actor.userId) {
        throw new HttpError(403, 'CASH_SESSION_FORBIDDEN');
      }
    }

    const branchId = input.branchId ?? session?.branchId ?? actor.branchId;
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    if (session && session.branchId !== branchId) throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');

    const expenseAccount = await tx.account.findUnique({ where: { code: input.expenseAcctCode } });
    if (!expenseAccount || !expenseAccount.isActive || !expenseAccount.isPostable || expenseAccount.type !== 'EXPENSE') {
      throw new HttpError(422, 'INVALID_EXPENSE_ACCOUNT');
    }
    const paymentAccount = await tx.account.findUnique({ where: { code: input.paymentAcctCode } });
    if (!paymentAccount || !paymentAccount.isActive || !paymentAccount.isPostable) {
      throw new HttpError(422, 'INVALID_PAYMENT_ACCOUNT');
    }
    if (input.receiptImageUrl) {
      const filename = input.receiptImageUrl.slice('/api/v1/uploads/'.length);
      const upload = await tx.uploadedFile.findUnique({ where: { filename } });
      if (
        !upload ||
        upload.branchId !== branchId ||
        (upload.uploadedById !== actor.userId && actor.role !== 'ADMIN')
      ) {
        throw new HttpError(422, 'INVALID_RECEIPT_IMAGE');
      }
    }

    const amountOriginal = roundHalfUp(input.amountOriginal);
    if (!amountOriginal.gt(0)) throw new HttpError(422, 'INVALID_EXPENSE_AMOUNT');
    let rate = toDecimal(1);
    if (input.currency === 'USD') {
      const resolved = await resolveExchangeRate(tx as unknown as PrismaClient, input.expenseDate);
      rate = toDecimal(resolved.exchangeRate.officialRate);
    }
    const amountBaseNio = roundHalfUp(amountOriginal.mul(rate));

    let payablePlan: {
      supplierId: string;
      invoiceNumber: string;
      dueDate: Date;
      installments: Array<{ dueDate: Date; amountOriginal: ReturnType<typeof roundHalfUp>; amountBaseNio: ReturnType<typeof roundHalfUp> }>;
    } | null = null;
    if (input.payable) {
      const supplier = await tx.supplier.findUnique({ where: { id: input.payable.supplierId } });
      if (!supplier) throw new HttpError(404, 'SUPPLIER_NOT_FOUND');

      const parsedInstallments = input.payable.installments.map((item) => {
        if (!isDateOnlyString(item.dueDate)) throw new HttpError(422, 'INVALID_INSTALLMENT_DUE_DATE');
        const dueDate = dateOnlyToUtcDate(item.dueDate);
        if (dueDate.getTime() < expenseDate.getTime()) {
          throw new HttpError(422, 'INVALID_INSTALLMENT_DUE_DATE');
        }
        return { dueDate, amountOriginal: roundHalfUp(item.amountOriginal) };
      });
      if (!parsedInstallments.length) throw new HttpError(422, 'INSTALLMENT_SUM_MISMATCH');
      const installmentSum = parsedInstallments.reduce(
        (sum, item) => sum.plus(item.amountOriginal),
        toDecimal(0),
      );
      if (!installmentSum.eq(amountOriginal)) throw new HttpError(422, 'INSTALLMENT_SUM_MISMATCH');

      let allocatedBase = toDecimal(0);
      const installments = parsedInstallments.map((item, index) => {
        const installmentBaseNio =
          index === parsedInstallments.length - 1
            ? amountBaseNio.minus(allocatedBase)
            : roundHalfUp(item.amountOriginal.mul(rate));
        allocatedBase = allocatedBase.plus(installmentBaseNio);
        return { ...item, amountBaseNio: installmentBaseNio };
      });
      const dueDate = parsedInstallments.reduce(
        (earliest, item) => (item.dueDate.getTime() < earliest.getTime() ? item.dueDate : earliest),
        parsedInstallments[0].dueDate,
      );
      payablePlan = {
        supplierId: input.payable.supplierId,
        invoiceNumber: input.payable.invoiceNumber.trim(),
        dueDate,
        installments,
      };
    }

    const expense = await tx.businessExpense.create({
      data: {
        branchId,
        cashSessionId: session?.id ?? null,
        expenseDate,
        category: input.category,
        expenseAcctCode: input.expenseAcctCode,
        paymentAcctCode: input.paymentAcctCode,
        description: input.description,
        currency: input.currency,
        exchangeRate: rate.toFixed(4),
        amountOriginal: amountOriginal.toFixed(2),
        amountBaseNio: amountBaseNio.toFixed(2),
        receiptImageUrl: input.receiptImageUrl ?? null,
        createdById: actor.userId,
      },
    });

    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: expenseDate,
      branchId,
      sourceModule: 'EXPENSE',
      sourceId: expense.id,
      description: `Gasto ${input.category}: ${input.description}`.slice(0, 300),
      createdById: actor.userId,
      lines: [
        {
          accountCode: input.expenseAcctCode,
          debitBase: amountBaseNio.toFixed(2),
          currency: input.currency,
          amountOriginal: amountOriginal.toFixed(2),
          exchangeRate: rate.toFixed(4),
          memo: input.description,
        },
        {
          accountCode: input.paymentAcctCode,
          creditBase: amountBaseNio.toFixed(2),
          currency: input.currency,
          amountOriginal: amountOriginal.toFixed(2),
          exchangeRate: rate.toFixed(4),
          memo: `Pago ${input.category}`,
        },
      ],
    });

    let payableId: string | null = null;
    if (payablePlan) {
      try {
        const payable = await tx.payable.create({
          data: {
            branchId,
            supplierId: payablePlan.supplierId,
            invoiceNumber: payablePlan.invoiceNumber,
            currency: input.currency,
            exchangeRate: rate.toFixed(4),
            totalOriginal: amountOriginal.toFixed(2),
            totalBaseNio: amountBaseNio.toFixed(2),
            paidBaseNio: '0.00',
            dueDate: payablePlan.dueDate,
            journalEntryId: entry.id,
          },
        });
        payableId = payable.id;
        await tx.payableInstallment.createMany({
          data: payablePlan.installments.map((item, index) => ({
            payableId: payable.id,
            installmentNumber: index + 1,
            dueDate: item.dueDate,
            amountOriginal: item.amountOriginal.toFixed(2),
            amountBaseNio: item.amountBaseNio.toFixed(2),
          })),
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) throw new HttpError(409, 'PAYABLE_DUPLICATE_INVOICE');
        throw error;
      }
    }

    const updated = await tx.businessExpense.update({
      where: { id: expense.id },
      data: { journalEntryId: entry.id, payableId },
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'EXPENSE_CREATED',
      entityType: 'BusinessExpense',
      entityId: expense.id,
      metadata: {
        branchId,
        cashSessionId: session?.id ?? null,
        expenseAcctCode: input.expenseAcctCode,
        paymentAcctCode: input.paymentAcctCode,
        amountBaseNio: amountBaseNio.toFixed(2),
        journalEntryId: entry.id,
        ...(payableId && input.payable
          ? { payableId, supplierId: input.payable.supplierId, invoiceNumber: input.payable.invoiceNumber.trim() }
          : {}),
      },
      ipAddress: ipAddress ?? null,
    });

    return { expense: updated, journalEntryId: entry.id };
  });
}

export async function listExpenses(prisma: PrismaClient, actor: AuthContext, input: ListExpensesInput) {
  if (input.branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(input.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  if (input.from && !isDateOnlyString(input.from)) throw new HttpError(422, 'INVALID_EXPENSE_DATE');
  if (input.to && !isDateOnlyString(input.to)) throw new HttpError(422, 'INVALID_EXPENSE_DATE');
  const branchId = input.branchId ?? (actor.role === 'ADMIN' ? undefined : actor.branchId);
  const where = {
    ...(branchId ? { branchId } : {}),
    ...(input.from || input.to
      ? {
          expenseDate: {
            ...(input.from ? { gte: dateOnlyToUtcDate(input.from) } : {}),
            ...(input.to ? { lte: dateOnlyToUtcDate(input.to) } : {}),
          },
        }
      : {}),
  };
  const [expenses, total] = await Promise.all([
    prisma.businessExpense.findMany({
      where,
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      skip: (input.page - 1) * input.limit,
      take: input.limit,
    }),
    prisma.businessExpense.count({ where }),
  ]);
  return {
    expenses: expenses.map(serializeExpense),
    pagination: {
      page: input.page,
      limit: input.limit,
      total,
      pages: total === 0 ? 0 : Math.ceil(total / input.limit),
    },
  };
}
