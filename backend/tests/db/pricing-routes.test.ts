import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'pricing-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], tariffIds: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeUser(tag: string, role: UserRole) {
  const branch = await prisma.branch.findFirst({ where: { active: true }, select: { id: true } });
  if (!branch) throw new Error('No active branch in test DB');
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `pr_${tag}_${id}`,
      email: `pr_${tag}_${id}@example.test`,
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

async function makeTariff(isActive = true) {
  const tag = suffix();
  const tariff = await prisma.tariff.create({
    data: {
      code: `PR_${tag}`.toUpperCase().slice(0, 20),
      name: `Tarifa ruta ${tag}`,
      modality: 'AIR',
      currency: 'USD',
      weightUnit: 'LB',
      ratePerLb: '6.50',
      taxRate: '0.1500',
      isTaxable: false,
      specialArticleFee: '10.00',
      isActive,
    },
  });
  created.tariffIds.push(tariff.id);
  return tariff;
}

async function cleanup() {
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.tariffIds.length) {
    await prisma.tariff.deleteMany({ where: { id: { in: created.tariffIds } } });
    created.tariffIds = [];
  }
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('POST /api/v1/shipments/quote', () => {
  it('requires authentication', async () => {
    const response = await request(app).post('/api/v1/shipments/quote').send({});
    expect(response.status).toBe(401);
  });

  it('forbids roles outside ADMIN, CAJERO and OPERADOR_BODEGA', async () => {
    const tariff = await makeTariff();
    for (const role of ['CONTADOR', 'REPARTIDOR'] as const) {
      const { user, branchId } = await makeUser(`forbidden_${role}`, role);
      const response = await request(app)
        .post('/api/v1/shipments/quote')
        .set('Authorization', tokenFor(user, branchId))
        .send({ tariffId: tariff.id, weightLb: '1.45' });
      expect(response.status).toBe(403);
    }
  });

  it('validates tariff and weight fields', async () => {
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('validation', 'CAJERO');
    const auth = tokenFor(user, branchId);
    for (const body of [
      { tariffId: tariff.id },
      { tariffId: tariff.id, weightLb: '0' },
      { tariffId: tariff.id, weightLb: '1.23456' },
      { tariffId: tariff.id, weightLb: 'abc' },
      { tariffId: tariff.id, weightLb: '1', applyTax: true },
      { tariffId: tariff.id, weightLb: '1', taxExempt: true },
      { weightLb: '1' },
    ]) {
      const response = await request(app).post('/api/v1/shipments/quote').set('Authorization', auth).send(body);
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('VALIDATION_ERROR');
    }
  });

  it('accepts exact weights below one pound', async () => {
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('subpound', 'CAJERO');
    const response = await request(app)
      .post('/api/v1/shipments/quote')
      .set('Authorization', tokenFor(user, branchId))
      .send({ tariffId: tariff.id, weightLb: '0.5' });
    expect(response.status).toBe(200);
    expect(response.body.quote).toMatchObject({ weightLb: '0.5000', freightUsd: '3.25', totalUsd: '3.25' });
  });

  it('quotes for CAJERO, OPERADOR_BODEGA and ADMIN with exact weight and stale rate alert', async () => {
    const tariff = await makeTariff();
    for (const role of ['CAJERO', 'OPERADOR_BODEGA', 'ADMIN'] as const) {
      const { user, branchId } = await makeUser(`allowed_${role}`, role);
      const response = await request(app)
        .post('/api/v1/shipments/quote')
        .set('Authorization', tokenFor(user, branchId))
        .send({ tariffId: tariff.id, weightLb: '1.45' });
      expect(response.status).toBe(200);
      expect(response.body.quote).toMatchObject({
        weightLb: '1.4500',
        freightUsd: '9.43',
        taxUsd: '0.00',
        totalUsd: '9.43',
        tariff: { id: tariff.id, isTaxable: false },
        rateStaleAlert: true,
      });
    }
  });

  it('returns 422 for inactive tariffs', async () => {
    const tariff = await makeTariff(false);
    const { user, branchId } = await makeUser('inactive', 'CAJERO');
    const response = await request(app)
      .post('/api/v1/shipments/quote')
      .set('Authorization', tokenFor(user, branchId))
      .send({ tariffId: tariff.id, weightLb: '1' });
    expect(response.status).toBe(422);
    expect(response.body.error).toBe('TARIFF_INACTIVE');
  });
});
