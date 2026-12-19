import { Prisma, type PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp } from '../utils/decimal.js';
import { postJournalEntryInTransaction } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';

const EMPLOYEE_AR_ACCOUNT = '1103.02';
const CASH_ACCOUNT = '1101.01';
const BANK_ACCOUNT = '1102.01';

const receivableInclude = {
  employee: { select: { id: true, userId: true, branchId: true, user: { select: { fullName: true } } } },
  cashSession: { select: { id: true, status: true } },
  settlementCashSession: { select: { id: true } },
  generalErrand: { select: { id: true, errandCode: true } },
} satisfies Prisma.EmployeeReceivableInclude;

type ReceivableWithRelations = Prisma.EmployeeReceivableGetPayload<{ include: typeof receivableInclude }>;

export interface ListEmployeeReceivablesInput {
  branchId?: string;
  status?: 'OPEN' | 'SETTLED';
  employeeId?: string;
}

export interface SettleEmployeeReceivableInput {
  method: 'CASH_REPLENISHMENT' | 'BANK_TRANSFER';
  cashSessionId?: string | null;
}

export function serializeEmployeeReceivable(receivable: ReceivableWithRelations) {
  return {
    id: receivable.id,
    employeeId: receivable.employeeId,
    employeeName: receivable.employee.user.fullName,
    branchId: receivable.branchId,
    sourceType: receivable.sourceType,
    cashSessionId: receivable.cashSessionId,
    deliveryRunId: receivable.deliveryRunId,
    generalErrandId: receivable.generalErrandId,
    generalErrandCode: receivable.generalErrand?.errandCode ?? null,
    amountNio: receivable.amountNio.toFixed(2),
    status: receivable.status,
    originJournalEntryId: receivable.originJournalEntryId,
    settlementJournalEntryId: receivable.settlementJournalEntryId,
    settlementCashSessionId: receivable.settlementCashSessionId,
    settledMethod: receivable.settledMethod,
    notes: receivable.notes,
    createdAt: receivable.createdAt.toISOString(),
    settledAt: receivable.settledAt ? receivable.settledAt.toISOString() : null,
  };
}

export async function listEmployeeReceivables(
  prisma: PrismaClient,
  actor: AuthContext,
  input: ListEmployeeReceivablesInput,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');
  if (input.branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(input.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const branchId = input.branchId ?? (actor.role === 'ADMIN' ? undefined : actor.branchId);
  const receivables = await prisma.employeeReceivable.findMany({
    where: {
      ...(branchId ? { branchId } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
    },
    include: receivableInclude,
    orderBy: [{ createdAt: 'desc' }],
    take: 200,
  });
  return receivables.map(serializeEmployeeReceivable);
}

export async function settleEmployeeReceivable(
  prisma: PrismaClient,
  id: string,
  input: SettleEmployeeReceivableInput,
  actor: AuthContext,
  ipAddress: string | null,
) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`employee-receivable:${id}`}))::text AS lock`;
    const receivable = await tx.employeeReceivable.findUnique({ where: { id }, include: receivableInclude });
    if (!receivable) throw new HttpError(404, 'RECEIVABLE_NOT_FOUND');
    if (actor.role !== 'ADMIN' && !actor.branchIds.includes(receivable.branchId)) {
      throw new HttpError(403, 'BRANCH_FORBIDDEN');
    }
    if (receivable.status !== 'OPEN') throw new HttpError(409, 'RECEIVABLE_ALREADY_SETTLED');

    let settlementCashSessionId: string | null = null;
    let debitAccountCode = BANK_ACCOUNT;
    if (input.method === 'CASH_REPLENISHMENT') {
      if (!input.cashSessionId) throw new HttpError(422, 'CASH_SESSION_REQUIRED');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cash-session:${input.cashSessionId}`}))::text AS lock`;
      const session = await tx.cashRegisterSession.findUnique({ where: { id: input.cashSessionId } });
      if (!session) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      if (session.status !== 'OPEN') throw new HttpError(409, 'CASH_SESSION_CLOSED');
      if (session.branchId !== receivable.branchId) throw new HttpError(422, 'CASH_SESSION_BRANCH_MISMATCH');
      settlementCashSessionId = session.id;
      debitAccountCode = CASH_ACCOUNT;
    } else if (input.cashSessionId) {
      throw new HttpError(422, 'CASH_SESSION_NOT_APPLICABLE');
    }

    const amount = roundHalfUp(receivable.amountNio);
    const entry = await postJournalEntryInTransaction(tx, {
      entryDate: nicaraguaToday(),
      branchId: receivable.branchId,
      sourceModule: 'EMPLOYEE_RECEIVABLE_SETTLEMENT',
      sourceId: receivable.id,
      description: `Liquidación CxC empleado ${receivable.employee.user.fullName} (${input.method})`,
      createdById: actor.userId,
      lines: [
        {
          accountCode: debitAccountCode,
          debitBase: amount.toFixed(2),
          employeeId: receivable.employeeId,
          memo: input.method === 'CASH_REPLENISHMENT' ? 'Reposición en caja' : 'Transferencia bancaria',
        },
        {
          accountCode: EMPLOYEE_AR_ACCOUNT,
          creditBase: amount.toFixed(2),
          employeeId: receivable.employeeId,
          memo: `Cancelación CxC ${receivable.sourceType}`,
        },
      ],
    });

    const updated = await tx.employeeReceivable.update({
      where: { id },
      data: {
        status: 'SETTLED',
        settlementJournalEntryId: entry.id,
        settlementCashSessionId,
        settledMethod: input.method,
        settledAt: new Date(),
      },
      include: receivableInclude,
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'EMPLOYEE_RECEIVABLE_SETTLED',
      entityType: 'EmployeeReceivable',
      entityId: receivable.id,
      metadata: {
        branchId: receivable.branchId,
        employeeId: receivable.employeeId,
        method: input.method,
        amountNio: amount.toFixed(2),
        journalEntryId: entry.id,
        settlementCashSessionId,
      },
      ipAddress,
    });

    return updated;
  });
}
