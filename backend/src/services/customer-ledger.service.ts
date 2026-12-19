import type { Prisma, PrismaClient } from '@prisma/client';
import type { AuthContext } from '../types/express.js';
import { HttpError } from '../http/errors.js';
import { formatDateOnly, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export interface CustomerLedgerInput {
  branchId?: string;
}

function assertBranch(actor: AuthContext, branchId: string): void {
  if (actor.role === 'ADMIN') return;
  if (!actor.branchIds.includes(branchId)) throw new HttpError(403, 'BRANCH_FORBIDDEN');
}

export async function getCustomerLedger(
  prisma: PrismaClient,
  actor: AuthContext,
  customerId: string,
  input: CustomerLedgerInput,
) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');

  const where: Prisma.CustomerLedgerEntryWhereInput = {
    customerId,
    balanceNio: { gt: 0 },
    status: { in: ['OPEN', 'PARTIAL', 'OVERDUE'] },
  };
  if (input.branchId) {
    assertBranch(actor, input.branchId);
    where.branchId = input.branchId;
  } else if (actor.role !== 'ADMIN') {
    where.branchId = { in: actor.branchIds };
  }

  const entries = await prisma.customerLedgerEntry.findMany({
    where,
    include: {
      shipment: { select: { trackingCode: true } },
      payment: { select: { receiptNumber: true } },
    },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });

  const today = nicaraguaToday();
  let totalBalance = toDecimal(0);
  let overdueBalance = toDecimal(0);
  const serializedEntries = entries.map((entry) => {
    const dueDate = entry.dueDate ? formatDateOnly(entry.dueDate) : null;
    const isOverdue = dueDate !== null && dueDate < today && entry.balanceNio.gt(0);
    totalBalance = totalBalance.plus(entry.balanceNio);
    if (isOverdue) overdueBalance = overdueBalance.plus(entry.balanceNio);
    return {
      id: entry.id,
      branchId: entry.branchId,
      shipmentId: entry.shipmentId,
      shipmentTrackingCode: entry.shipment?.trackingCode ?? null,
      paymentId: entry.paymentId,
      receiptNumber: entry.payment?.receiptNumber ?? null,
      entryType: entry.entryType,
      description: entry.description,
      dueDate,
      amountBaseNio: entry.amountBaseNio.toFixed(2),
      paidBaseNio: entry.paidBaseNio.toFixed(2),
      balanceNio: entry.balanceNio.toFixed(2),
      status: entry.status,
      isOverdue,
      createdAt: entry.createdAt.toISOString(),
    };
  });

  return {
    customer: {
      id: customer.id,
      code: customer.code,
      fullName: customer.fullName,
      creditEnabled: customer.creditEnabled,
      creditLimitNio: customer.creditLimitNio.toFixed(2),
    },
    summary: {
      totalBalanceNio: roundHalfUp(totalBalance).toFixed(2),
      overdueBalanceNio: roundHalfUp(overdueBalance).toFixed(2),
      openEntries: serializedEntries.length,
    },
    entries: serializedEntries,
  };
}
