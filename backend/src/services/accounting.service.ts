import type { Currency, Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { writeAuditLog } from './audit.service.js';
import {
  dateOnlyToUtcDate,
  formatDateOnly,
  isDateOnlyString,
  nicaraguaToday,
  periodBounds,
  periodCodeFor,
} from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export type AccountingDb = PrismaClient | Prisma.TransactionClient;

export const ROUNDING_ACCOUNT_CODE = '5301.02';

export interface JournalLineInput {
  accountCode: string;
  debitBase?: Prisma.Decimal | number | string;
  creditBase?: Prisma.Decimal | number | string;
  currency?: Currency;
  amountOriginal?: Prisma.Decimal | number | string;
  exchangeRate?: Prisma.Decimal | number | string;
  employeeId?: string | null;
  memo?: string | null;
}

export interface PostJournalEntryInput {
  entryDate: Date | string;
  branchId: string;
  sourceModule: string;
  sourceId: string;
  description: string;
  createdById: string;
  lines: JournalLineInput[];
}

export type JournalEntryWithLines = Prisma.JournalEntryGetPayload<{
  include: { lines: { include: { account: true } } };
}>;

interface NormalizedLine {
  accountCode: string;
  debitBase: ReturnType<typeof toDecimal>;
  creditBase: ReturnType<typeof toDecimal>;
  currency: Currency;
  amountOriginal: ReturnType<typeof toDecimal>;
  exchangeRate: ReturnType<typeof toDecimal>;
  employeeId: string | null;
  memo: string | null;
}

function normalizeEntryDate(value: Date | string): Date {
  if (typeof value === 'string') {
    if (isDateOnlyString(value)) {
      return dateOnlyToUtcDate(value);
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new HttpError(422, 'VALIDATION_ERROR');
    }
    return dateOnlyToUtcDate(formatDateOnly(parsed));
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new HttpError(422, 'VALIDATION_ERROR');
  }
  return dateOnlyToUtcDate(formatDateOnly(value));
}

function parseAmount(value: Prisma.Decimal | number | string | undefined, fallback: string): ReturnType<typeof toDecimal> {
  try {
    const decimal = toDecimal(value ?? fallback);
    if (!decimal.isFinite()) throw new Error('not finite');
    return decimal;
  } catch {
    throw new HttpError(422, 'INVALID_JOURNAL_LINE');
  }
}

function normalizeLines(lines: JournalLineInput[]): NormalizedLine[] {
  if (!Array.isArray(lines) || lines.length < 2) {
    throw new HttpError(422, 'INVALID_JOURNAL_LINE');
  }

  return lines.map((line) => {
    const debit = roundHalfUp(parseAmount(line.debitBase, '0'));
    const credit = roundHalfUp(parseAmount(line.creditBase, '0'));
    if (
      debit.isNegative() ||
      credit.isNegative() ||
      (debit.isZero() && credit.isZero()) ||
      (!debit.isZero() && !credit.isZero())
    ) {
      throw new HttpError(422, 'INVALID_JOURNAL_LINE');
    }
    if (!line.accountCode || typeof line.accountCode !== 'string') {
      throw new HttpError(422, 'INVALID_JOURNAL_LINE');
    }

    const currency: Currency = line.currency ?? 'NIO';
    const exchangeRate = roundHalfUp(parseAmount(line.exchangeRate, '1'), 4);
    if (!exchangeRate.isPositive()) {
      throw new HttpError(422, 'INVALID_JOURNAL_LINE');
    }
    const amountOriginal = roundHalfUp(
      parseAmount(line.amountOriginal, debit.plus(credit).toFixed(2)),
    );

    return {
      accountCode: line.accountCode,
      debitBase: debit,
      creditBase: credit,
      currency,
      amountOriginal,
      exchangeRate,
      employeeId: line.employeeId ?? null,
      memo: line.memo ?? null,
    };
  });
}

async function loadValidatedAccounts(
  tx: Prisma.TransactionClient,
  codes: string[],
): Promise<Map<string, { id: string; code: string }>> {
  const uniqueCodes = [...new Set(codes)];
  const accounts = await tx.account.findMany({
    where: { code: { in: uniqueCodes } },
    select: { id: true, code: true, isActive: true, isPostable: true },
  });
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  for (const code of uniqueCodes) {
    const account = byCode.get(code);
    if (!account || !account.isActive || !account.isPostable) {
      throw new HttpError(422, 'INVALID_ACCOUNT');
    }
  }
  return new Map(accounts.map((account) => [account.code, { id: account.id, code: account.code }]));
}

async function ensureOpenPeriod(tx: Prisma.TransactionClient, periodCode: string) {
  const bounds = periodBounds(periodCode);
  const period = await tx.accountingPeriod.upsert({
    where: { periodCode },
    update: {},
    create: {
      periodCode,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      status: 'OPEN',
    },
  });
  if (period.status === 'CLOSED') {
    throw new HttpError(422, 'ACCOUNTING_PERIOD_CLOSED');
  }
  return period;
}

async function nextEntryNumber(tx: Prisma.TransactionClient, periodCode: string): Promise<string> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`journal-entry:${periodCode}`}))::text AS lock`;
  const existing = await tx.journalEntry.findMany({
    where: { periodCode },
    select: { entryNumber: true },
  });
  let maxSuffix = 0;
  for (const row of existing) {
    const match = /-(\d+)$/.exec(row.entryNumber);
    if (match) {
      const suffix = Number.parseInt(match[1], 10);
      if (suffix > maxSuffix) maxSuffix = suffix;
    }
  }
  const next = String(maxSuffix + 1).padStart(4, '0');
  return `AS-${periodCode.replace('-', '')}-${next}`;
}

export async function postJournalEntryInTransaction(
  tx: Prisma.TransactionClient,
  input: PostJournalEntryInput,
): Promise<JournalEntryWithLines> {
  const entryDate = normalizeEntryDate(input.entryDate);
  const periodCode = periodCodeFor(entryDate);
  await ensureOpenPeriod(tx, periodCode);

  const lines = normalizeLines(input.lines);
  const accounts = await loadValidatedAccounts(
    tx,
    lines.map((line) => line.accountCode),
  );

  let totalDebit = lines.reduce((sum, line) => sum.plus(line.debitBase), toDecimal('0'));
  let totalCredit = lines.reduce((sum, line) => sum.plus(line.creditBase), toDecimal('0'));
  const difference = totalDebit.minus(totalCredit);

  if (difference.abs().greaterThan('0.05')) {
    throw new HttpError(422, 'UNBALANCED_ENTRY');
  }

  if (!difference.isZero()) {
    const roundingAccounts = await loadValidatedAccounts(tx, [ROUNDING_ACCOUNT_CODE]);
    const roundingAccount = roundingAccounts.get(ROUNDING_ACCOUNT_CODE);
    if (!roundingAccount) throw new HttpError(422, 'INVALID_ACCOUNT');

    if (difference.isPositive()) {
      lines.push({
        accountCode: ROUNDING_ACCOUNT_CODE,
        debitBase: toDecimal('0'),
        creditBase: difference,
        currency: 'NIO',
        amountOriginal: difference,
        exchangeRate: toDecimal('1'),
        employeeId: null,
        memo: 'Ajuste por redondeo monetario',
      });
      totalCredit = totalCredit.plus(difference);
    } else {
      const adjustment = difference.abs();
      lines.push({
        accountCode: ROUNDING_ACCOUNT_CODE,
        debitBase: adjustment,
        creditBase: toDecimal('0'),
        currency: 'NIO',
        amountOriginal: adjustment,
        exchangeRate: toDecimal('1'),
        employeeId: null,
        memo: 'Ajuste por redondeo monetario',
      });
      totalDebit = totalDebit.plus(adjustment);
    }
    accounts.set(ROUNDING_ACCOUNT_CODE, roundingAccount);
  }

  if (!totalDebit.equals(totalCredit)) {
    throw new HttpError(422, 'UNBALANCED_ENTRY');
  }

  const entryNumber = await nextEntryNumber(tx, periodCode);
  const entry = await tx.journalEntry.create({
    data: {
      entryNumber,
      entryDate,
      periodCode,
      branchId: input.branchId,
      sourceModule: input.sourceModule,
      sourceId: input.sourceId,
      description: input.description,
      status: 'POSTED',
      createdById: input.createdById,
    },
  });

  for (const line of lines) {
    const account = accounts.get(line.accountCode);
    if (!account) throw new HttpError(422, 'INVALID_ACCOUNT');
    await tx.journalLine.create({
      data: {
        journalEntryId: entry.id,
        accountId: account.id,
        employeeId: line.employeeId,
        currency: line.currency,
        amountOriginal: line.amountOriginal.toFixed(2),
        exchangeRate: line.exchangeRate.toFixed(4),
        debitBase: line.debitBase.toFixed(2),
        creditBase: line.creditBase.toFixed(2),
        memo: line.memo,
      },
    });
  }

  return tx.journalEntry.findUniqueOrThrow({
    where: { id: entry.id },
    include: { lines: { include: { account: true } } },
  });
}

export async function postJournalEntry(
  prisma: PrismaClient,
  input: PostJournalEntryInput,
): Promise<JournalEntryWithLines> {
  return prisma.$transaction(
    (tx) => postJournalEntryInTransaction(tx, input),
    { maxWait: 5000, timeout: 15000 },
  );
}

export interface ReverseJournalEntryInput {
  createdById: string;
  entryDate?: Date | string;
  description?: string;
}

export async function reverseJournalEntry(
  prisma: PrismaClient,
  entryId: string,
  input: ReverseJournalEntryInput,
): Promise<{ original: JournalEntryWithLines; reversal: JournalEntryWithLines }> {
  return prisma.$transaction(
    async (tx) => {
      const original = await tx.journalEntry.findUnique({
        where: { id: entryId },
        include: { lines: { include: { account: true } } },
      });
      if (!original) throw new HttpError(404, 'JOURNAL_ENTRY_NOT_FOUND');
      if (original.status === 'REVERSED') {
        throw new HttpError(409, 'JOURNAL_ENTRY_ALREADY_REVERSED');
      }
      if (original.status !== 'POSTED') {
        throw new HttpError(422, 'JOURNAL_ENTRY_NOT_POSTED');
      }

      const reversalDate = input.entryDate
        ? normalizeEntryDate(input.entryDate)
        : dateOnlyToUtcDate(nicaraguaToday());

      const reversal = await postJournalEntryInTransaction(tx, {
        entryDate: reversalDate,
        branchId: original.branchId,
        sourceModule: original.sourceModule,
        sourceId: original.id,
        description: input.description ?? `Reversión: ${original.description}`,
        createdById: input.createdById,
        lines: original.lines.map((line) => ({
          accountCode: line.account.code,
          debitBase: line.creditBase.toFixed(2),
          creditBase: line.debitBase.toFixed(2),
          currency: line.currency,
          amountOriginal: line.amountOriginal.toFixed(2),
          exchangeRate: line.exchangeRate.toFixed(4),
          employeeId: line.employeeId,
          memo: line.memo,
        })),
      });

      const updatedOriginal = await tx.journalEntry.update({
        where: { id: original.id },
        data: { status: 'REVERSED', reversedByEntryId: reversal.id },
        include: { lines: { include: { account: true } } },
      });

      await writeAuditLog(tx, {
        userId: input.createdById,
        action: 'JOURNAL_ENTRY_REVERSED',
        entityType: 'JournalEntry',
        entityId: original.id,
        metadata: {
          reversalEntryId: reversal.id,
          reversalEntryNumber: reversal.entryNumber,
        },
      });

      return { original: updatedOriginal, reversal };
    },
    { maxWait: 5000, timeout: 15000 },
  );
}

export function serializeJournalEntry(entry: JournalEntryWithLines) {
  return {
    id: entry.id,
    entryNumber: entry.entryNumber,
    entryDate: formatDateOnly(entry.entryDate),
    periodCode: entry.periodCode,
    branchId: entry.branchId,
    sourceModule: entry.sourceModule,
    sourceId: entry.sourceId,
    description: entry.description,
    status: entry.status,
    reversedByEntryId: entry.reversedByEntryId,
    createdById: entry.createdById,
    createdAt: entry.createdAt.toISOString(),
    lines: entry.lines.map((line) => ({
      id: line.id,
      accountCode: line.account.code,
      accountName: line.account.name,
      employeeId: line.employeeId,
      currency: line.currency,
      amountOriginal: line.amountOriginal.toFixed(2),
      exchangeRate: line.exchangeRate.toFixed(4),
      debitBase: line.debitBase.toFixed(2),
      creditBase: line.creditBase.toFixed(2),
      memo: line.memo,
    })),
  };
}
