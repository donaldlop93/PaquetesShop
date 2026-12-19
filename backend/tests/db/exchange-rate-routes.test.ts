import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { resolveExchangeRate } from '../../src/services/exchange-rate.service';
import { nicaraguaToday } from '../../src/utils/accounting-date';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'exchange-rates-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const TEST_DATES = ['2099-06-10', '2099-06-15', '2099-06-20'];
const created = { userIds: [] as string[], branchIds: [] as string[], todayRow: null as null | { existed: boolean; data: Record<string, unknown> } };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeUser(tag: string, role: UserRole) {
  const branch = await prisma.branch.findFirst({ where: { active: true }, select: { id: true } });
  if (!branch) throw new Error('No active branch in test DB');
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `er_${tag}_${id}`,
      email: `er_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch.id } });
  created.userIds.push(user.id);
  return { user, branchId: branch.id };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken(
    { userId: user.id, role: user.role, branchId, employeeId: null },
    SECRET,
    '1h',
  )}`;
}

async function cleanup() {
  const dates = [...TEST_DATES, today];
  const rows = await prisma.exchangeRate.findMany({ where: { rateDate: { in: dates.map((d) => new Date(`${d}T00:00:00.000Z`)) } }, select: { id: true } });
  if (rows.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: rows.map((row) => row.id) } } });
    await prisma.exchangeRate.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  }
  if (created.todayRow?.existed && created.todayRow.data) {
    await prisma.exchangeRate.create({ data: created.todayRow.data as never });
  }
  created.todayRow = null;
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'EXCHANGE_RATE_' }, entityType: 'ExchangeRate', userId: null } });
}

const today = nicaraguaToday();

beforeAll(async () => {
  await prisma.$connect();
  const existing = await prisma.exchangeRate.findUnique({ where: { rateDate: new Date(`${today}T00:00:00.000Z`) } });
  if (existing) {
    created.todayRow = {
      existed: true,
      data: {
        rateDate: existing.rateDate,
        officialRate: existing.officialRate.toString(),
        buyRate: existing.buyRate.toString(),
        sellRate: existing.sellRate.toString(),
        source: existing.source,
        createdById: existing.createdById,
      },
    };
  } else {
    created.todayRow = { existed: false, data: {} };
  }
});

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('exchange rate service', () => {
  it('resolves the latest rate on or before the reference date and flags stale dates', async () => {
    await prisma.exchangeRate.createMany({
      data: [
        { rateDate: new Date('2099-06-10T00:00:00.000Z'), officialRate: '36.6243', buyRate: '36.5000', sellRate: '36.7500', source: 'BCN', createdById: 'test' },
        { rateDate: new Date('2099-06-15T00:00:00.000Z'), officialRate: '36.7000', buyRate: '36.6000', sellRate: '36.8000', source: 'BCN', createdById: 'test' },
        { rateDate: new Date('2099-06-20T00:00:00.000Z'), officialRate: '99.0000', buyRate: '99.0000', sellRate: '99.0000', source: 'BCN', createdById: 'test' },
      ],
    });

    const stale = await resolveExchangeRate(prisma, '2099-06-14');
    expect(stale.rateStaleAlert).toBe(true);
    expect(stale.requestedDate).toBe('2099-06-14');
    expect(stale.exchangeRate.officialRate.toFixed(4)).toBe('36.6243');

    const exact = await resolveExchangeRate(prisma, '2099-06-15');
    expect(exact.rateStaleAlert).toBe(false);
    expect(exact.exchangeRate.officialRate.toFixed(4)).toBe('36.7000');
  });

  it('returns EXCHANGE_RATE_NOT_FOUND when no rate exists on or before the reference date', async () => {
    await expect(resolveExchangeRate(prisma, '2000-01-01')).rejects.toMatchObject({
      status: 404,
      code: 'EXCHANGE_RATE_NOT_FOUND',
    });
  });
});

describe('exchange rate routes', () => {
  it('requires authentication for today and returns the latest rate with stale flag', async () => {
    const { user, branchId } = await makeUser('today', 'CAJERO');
    const auth = tokenFor(user, branchId);

    const unauth = await request(app).get('/api/v1/exchange-rates/today');
    expect(unauth.status).toBe(401);

    const todayExisting = await prisma.exchangeRate.findUnique({ where: { rateDate: new Date(`${today}T00:00:00.000Z`) } });
    if (todayExisting) {
      await prisma.auditLog.deleteMany({ where: { entityId: todayExisting.id } });
      await prisma.exchangeRate.delete({ where: { id: todayExisting.id } });
    }

    const response = await request(app).get('/api/v1/exchange-rates/today').set('Authorization', auth);
    expect(response.status).toBe(200);
    expect(response.body.rateStaleAlert).toBe(true);
    expect(response.body.exchangeRate.rateDate).toBe('2026-01-01');
    expect(response.body.exchangeRate.officialRate).toBe('36.6243');
  });

  it('allows ADMIN and CONTADOR to create and upsert daily rates, forbids other roles', async () => {
    const { user: contador, branchId } = await makeUser('contador', 'CONTADOR');
    const { user: cajero } = await makeUser('cajero', 'CAJERO');
    const auth = tokenFor(contador, branchId);

    const forbidden = await request(app)
      .post('/api/v1/exchange-rates')
      .set('Authorization', tokenFor(cajero, branchId))
      .send({ rateDate: '2099-06-10', officialRate: '36.6243', buyRate: '36.5000', sellRate: '36.7500' });
    expect(forbidden.status).toBe(403);

    const created = await request(app)
      .post('/api/v1/exchange-rates')
      .set('Authorization', auth)
      .send({ rateDate: '2099-06-10', officialRate: '36.6243', buyRate: '36.5000', sellRate: '36.7500' });
    expect(created.status).toBe(201);
    expect(created.body.exchangeRate).toMatchObject({
      rateDate: '2099-06-10',
      officialRate: '36.6243',
      buyRate: '36.5000',
      sellRate: '36.7500',
      source: 'BCN',
    });

    const updated = await request(app)
      .post('/api/v1/exchange-rates')
      .set('Authorization', auth)
      .send({ rateDate: '2099-06-10', officialRate: '36.7000', buyRate: '36.6000', sellRate: '36.8000', source: 'COMERCIAL' });
    expect(updated.status).toBe(200);
    expect(updated.body.exchangeRate.officialRate).toBe('36.7000');
    expect(updated.body.exchangeRate.source).toBe('COMERCIAL');

    const day = await prisma.exchangeRate.findUnique({ where: { rateDate: new Date('2099-06-10T00:00:00.000Z') } });
    expect(day?.createdById).toBe(contador.id);
    const audit = await prisma.auditLog.findMany({ where: { entityId: day?.id, action: { startsWith: 'EXCHANGE_RATE_' } } });
    expect(audit.map((row) => row.action).sort()).toEqual(['EXCHANGE_RATE_CREATED', 'EXCHANGE_RATE_UPDATED']);
  });

  it('validates rate dates and positive decimal rates', async () => {
    const { user, branchId } = await makeUser('invalid', 'ADMIN');
    const auth = tokenFor(user, branchId);

    for (const body of [
      { rateDate: '2099-02-30', officialRate: '36.6243', buyRate: '36.5', sellRate: '36.7' },
      { rateDate: '2099-06-10', officialRate: '0', buyRate: '36.5', sellRate: '36.7' },
      { rateDate: '2099-06-10', officialRate: '-1', buyRate: '36.5', sellRate: '36.7' },
      { rateDate: '2099-06-10', officialRate: '1.12345', buyRate: '36.5', sellRate: '36.7' },
    ]) {
      const response = await request(app).post('/api/v1/exchange-rates').set('Authorization', auth).send(body);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('VALIDATION_ERROR');
    }
  });

  it('returns today exact rate without stale alert when the date exists', async () => {
    const { user, branchId } = await makeUser('exact', 'ADMIN');
    const auth = tokenFor(user, branchId);
    const current = await prisma.exchangeRate.findUnique({ where: { rateDate: new Date(`${today}T00:00:00.000Z`) } });
    if (current) await prisma.exchangeRate.delete({ where: { id: current.id } });

    const posted = await request(app)
      .post('/api/v1/exchange-rates')
      .set('Authorization', auth)
      .send({ rateDate: today, officialRate: '36.8000', buyRate: '36.7000', sellRate: '36.9000' });
    expect(posted.status).toBe(201);

    const resolved = await request(app).get('/api/v1/exchange-rates/today').set('Authorization', auth);
    expect(resolved.status).toBe(200);
    expect(resolved.body.rateStaleAlert).toBe(false);
    expect(resolved.body.exchangeRate.officialRate).toBe('36.8000');
  });
});
