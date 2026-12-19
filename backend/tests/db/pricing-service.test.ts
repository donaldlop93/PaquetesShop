import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { quoteShipment } from '../../src/services/pricing.service';
import { pool, closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });

const created = {
  tariffIds: [] as string[],
  customerIds: [] as string[],
  userIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeTariff(overrides: Partial<{ ratePerLb: string; isTaxable: boolean; isActive: boolean; specialArticleFee: string; taxRate: string }> = {}) {
  const tag = suffix();
  const tariff = await prisma.tariff.create({
    data: {
      code: `QT_${tag}`.toUpperCase().slice(0, 20),
      name: `Tarifa ${tag}`,
      modality: 'AIR',
      currency: 'USD',
      weightUnit: 'LB',
      ratePerLb: overrides.ratePerLb ?? '6.50',
      taxRate: overrides.taxRate ?? '0.1500',
      minWeight: '1.0000',
      roundUpWeight: true,
      isTaxable: overrides.isTaxable ?? false,
      specialArticleFee: overrides.specialArticleFee ?? '10.00',
      isActive: overrides.isActive ?? true,
    },
  });
  created.tariffIds.push(tariff.id);
  return tariff;
}

async function makeCustomer() {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `CLI-${tag}`.slice(0, 20),
      fullName: `Cliente ${tag}`,
      phone: `5058${Math.floor(1000000 + Math.random() * 8999999)}`,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function makeRule(scope: 'CUSTOMER' | 'TARIFF', targetId: string, percent: string, tariffId?: string, customerId?: string) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `qr_${tag}`,
      email: `qr_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: 'Admin reglas',
      role: 'ADMIN',
    },
  });
  created.userIds.push(user.id);
  return prisma.discountRule.create({
    data: {
      scope,
      targetId,
      customerId: customerId ?? null,
      tariffId: tariffId ?? null,
      percent,
      active: true,
      createdById: user.id,
    },
  });
}

async function cleanup() {
  if (created.tariffIds.length || created.customerIds.length) {
    await prisma.discountRule.deleteMany({
      where: {
        OR: [
          ...(created.tariffIds.length ? [{ tariffId: { in: created.tariffIds } }] : []),
          ...(created.customerIds.length ? [{ customerId: { in: created.customerIds } }] : []),
        ],
      },
    });
  }
  if (created.userIds.length) await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  if (created.tariffIds.length) await prisma.tariff.deleteMany({ where: { id: { in: created.tariffIds } } });
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  created.tariffIds = [];
  created.customerIds = [];
  created.userIds = [];
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('quoteShipment', () => {
  it('quotes exact weight with tariff values and ignores legacy min/round-up fields', async () => {
    const tariff = await makeTariff();
    const quote = await quoteShipment(prisma, {
      tariffId: tariff.id,
      weightLb: '1.45',
      referenceDate: '2026-01-01',
    });
    expect(quote.tariff.code).toBe(tariff.code);
    expect(quote.weightLb).toBe('1.4500');
    expect(quote.freightUsd).toBe('9.43');
    expect(quote.taxUsd).toBe('0.00');
    expect(quote.totalUsd).toBe('9.43');
    expect(quote.exchangeRateUsed).toBe('36.6243');
    expect(quote.rateStaleAlert).toBe(false);
    expect(quote.discountScope).toBeNull();
  });

  it('rejects inactive tariffs', async () => {
    const tariff = await makeTariff({ isActive: false });
    await expect(
      quoteShipment(prisma, { tariffId: tariff.id, weightLb: '1' }),
    ).rejects.toMatchObject({ status: 422, code: 'TARIFF_INACTIVE' });
  });

  it('rejects missing tariff and missing customer', async () => {
    await expect(
      quoteShipment(prisma, { tariffId: 'missing-tariff', weightLb: '1' }),
    ).rejects.toMatchObject({ status: 404, code: 'TARIFF_NOT_FOUND' });
    const tariff = await makeTariff();
    await expect(
      quoteShipment(prisma, { tariffId: tariff.id, weightLb: '1', customerId: 'missing-customer' }),
    ).rejects.toMatchObject({ status: 404, code: 'CUSTOMER_NOT_FOUND' });
  });

  it('uses customer discount over tariff discount and never accumulates them', async () => {
    const tariff = await makeTariff();
    const customer = await makeCustomer();
    await makeRule('TARIFF', tariff.id, '50.00', tariff.id);
    const customerRule = await makeRule('CUSTOMER', customer.id, '10.00', undefined, customer.id);

    const quote = await quoteShipment(prisma, {
      tariffId: tariff.id,
      weightLb: '10',
      customerId: customer.id,
      referenceDate: '2026-01-01',
    });
    expect(quote.discountScope).toBe('CUSTOMER');
    expect(quote.discountRuleId).toBe(customerRule.id);
    expect(quote.discountPercent).toBe('10.00');
    expect(quote.freightUsd).toBe('65.00');
    expect(quote.discountAmountUsd).toBe('6.50');
    expect(quote.subtotalUsd).toBe('58.50');
    expect(quote.totalUsd).toBe('58.50');
    expect(quote.totalNio).toBe('2142.52');
  });

  it('falls back to tariff discount, applies special fee and taxable IVA', async () => {
    const tariff = await makeTariff({ isTaxable: true, specialArticleFee: '10.00' });
    await makeRule('TARIFF', tariff.id, '10.00', tariff.id);
    const quote = await quoteShipment(prisma, {
      tariffId: tariff.id,
      weightLb: '10',
      isSpecialArticle: true,
      referenceDate: '2026-01-01',
    });
    expect(quote.discountScope).toBe('TARIFF');
    expect(quote.freightUsd).toBe('65.00');
    expect(quote.discountAmountUsd).toBe('6.50');
    expect(quote.specialFeeUsd).toBe('10.00');
    expect(quote.subtotalUsd).toBe('68.50');
    expect(quote.taxUsd).toBe('10.28');
    expect(quote.totalUsd).toBe('78.78');
    expect(quote.tariff.isTaxable).toBe(true);
  });

  it('returns rateStaleAlert true when using an older rate without blocking the quote', async () => {
    const tariff = await makeTariff();
    const quote = await quoteShipment(prisma, {
      tariffId: tariff.id,
      weightLb: '1',
      referenceDate: '2026-01-02',
    });
    expect(quote.rateStaleAlert).toBe(true);
    expect(quote.exchangeRateDate).toBe('2026-01-01');
    expect(quote.freightUsd).toBe('6.50');
  });
});
