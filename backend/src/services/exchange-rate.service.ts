import type { ExchangeRate, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { writeAuditLog } from './audit.service.js';
import {
  dateOnlyToUtcDate,
  formatDateOnly,
  isDateOnlyString,
  nicaraguaToday,
} from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export interface ExchangeRateInput {
  rateDate: string;
  officialRate: string;
  buyRate: string;
  sellRate: string;
  source?: string;
}

export interface ResolvedExchangeRate {
  exchangeRate: ExchangeRate;
  requestedDate: string;
  rateStaleAlert: boolean;
}

function parseRate(value: string, field: string) {
  try {
    const decimal = roundHalfUp(toDecimal(value), 4);
    if (!decimal.isPositive() || decimal.greaterThan('99999999.9999')) {
      throw new Error('out of range');
    }
    return decimal;
  } catch {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
}

function serializeRateDate(value: Date): string {
  return formatDateOnly(value);
}

export function serializeExchangeRate(rate: ExchangeRate) {
  return {
    id: rate.id,
    rateDate: serializeRateDate(rate.rateDate),
    officialRate: rate.officialRate.toFixed(4),
    buyRate: rate.buyRate.toFixed(4),
    sellRate: rate.sellRate.toFixed(4),
    source: rate.source,
    createdById: rate.createdById,
    createdAt: rate.createdAt.toISOString(),
  };
}

export async function upsertExchangeRate(
  prisma: PrismaClient,
  input: ExchangeRateInput,
  userId: string,
  ipAddress?: string | null,
): Promise<{ exchangeRate: ExchangeRate; created: boolean }> {
  if (!isDateOnlyString(input.rateDate)) {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
  const rateDate = dateOnlyToUtcDate(input.rateDate);
  const officialRate = parseRate(input.officialRate, 'officialRate');
  const buyRate = parseRate(input.buyRate, 'buyRate');
  const sellRate = parseRate(input.sellRate, 'sellRate');
  const source = input.source?.trim() || 'BCN';

  return prisma.$transaction(async (tx) => {
    const existing = await tx.exchangeRate.findUnique({ where: { rateDate } });
    const exchangeRate = await tx.exchangeRate.upsert({
      where: { rateDate },
      update: {
        officialRate: officialRate.toFixed(4),
        buyRate: buyRate.toFixed(4),
        sellRate: sellRate.toFixed(4),
        source,
      },
      create: {
        rateDate,
        officialRate: officialRate.toFixed(4),
        buyRate: buyRate.toFixed(4),
        sellRate: sellRate.toFixed(4),
        source,
        createdById: userId,
      },
    });

    await writeAuditLog(tx, {
      userId,
      action: existing ? 'EXCHANGE_RATE_UPDATED' : 'EXCHANGE_RATE_CREATED',
      entityType: 'ExchangeRate',
      entityId: exchangeRate.id,
      metadata: {
        rateDate: input.rateDate,
        officialRate: exchangeRate.officialRate.toFixed(4),
        buyRate: exchangeRate.buyRate.toFixed(4),
        sellRate: exchangeRate.sellRate.toFixed(4),
        source,
      },
      ipAddress: ipAddress ?? null,
    });

    return { exchangeRate, created: existing === null };
  });
}

export async function resolveExchangeRate(
  prisma: PrismaClient,
  referenceDate?: string | Date,
): Promise<ResolvedExchangeRate> {
  let requestedDate: string;
  if (referenceDate === undefined) {
    requestedDate = nicaraguaToday();
  } else if (typeof referenceDate === 'string') {
    if (!isDateOnlyString(referenceDate)) throw new HttpError(422, 'VALIDATION_ERROR');
    requestedDate = referenceDate;
  } else {
    requestedDate = formatDateOnly(referenceDate);
  }

  const exchangeRate = await prisma.exchangeRate.findFirst({
    where: { rateDate: { lte: dateOnlyToUtcDate(requestedDate) } },
    orderBy: { rateDate: 'desc' },
  });
  if (!exchangeRate) throw new HttpError(404, 'EXCHANGE_RATE_NOT_FOUND');

  return {
    exchangeRate,
    requestedDate,
    rateStaleAlert: serializeRateDate(exchangeRate.rateDate) !== requestedDate,
  };
}

export async function listExchangeRates(prisma: PrismaClient, limit = 60): Promise<ExchangeRate[]> {
  return prisma.exchangeRate.findMany({
    orderBy: { rateDate: 'desc' },
    take: Math.min(Math.max(limit, 1), 366),
  });
}
