import type { Currency, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { dateOnlyToUtcDate, formatDateOnly, isDateOnlyString } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { resolveExchangeRate } from './exchange-rate.service.js';

const PAYMENT_ACCOUNTS: Record<string, { currency: Currency | null; cash: boolean }> = {
  '1101.01': { currency: 'NIO', cash: true },
  '1101.02': { currency: 'USD', cash: true },
  '1102.01': { currency: 'NIO', cash: false },
  '1102.02': { currency: 'USD', cash: false },
  '2101.01': { currency: null, cash: false },
};

const RECEIPT_PATTERN = /^\/api\/v1\/uploads\/[0-9a-f-]{36}\.(jpg|webp)$/;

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

    const updated = await tx.businessExpense.update({
      where: { id: expense.id },
      data: { journalEntryId: entry.id },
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
