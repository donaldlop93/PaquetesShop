import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'tariff-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], tariffIds: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeUser(role: UserRole) {
  const branch = await prisma.branch.findFirst({ where: { active: true }, select: { id: true } });
  if (!branch) throw new Error('No active branch in test DB');
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `tf_${id}`,
      email: `tf_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: 'Usuario tarifas',
      role,
    },
  });
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch.id } });
  created.userIds.push(user.id);
  return { user, branchId: branch.id };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function cleanup() {
  if (created.tariffIds.length) {
    await prisma.tariff.deleteMany({ where: { id: { in: created.tariffIds } } });
    created.tariffIds = [];
  }
  if (created.userIds.length) {
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('tariff routes', () => {
  it('requires authentication', async () => {
    expect((await request(app).get('/api/v1/tariffs')).status).toBe(401);
  });

  it('lists active tariffs with boolean tax flag for operational roles', async () => {
    const { user, branchId } = await makeUser('CAJERO');
    const admin = await makeUser('ADMIN');
    const unique = suffix().slice(0, 8).toUpperCase();
    const code = `T${unique}`;
    const inactiveCode = `A${unique}`;
    const inactive = await prisma.tariff.create({
      data: {
        code: inactiveCode,
        name: 'Tarifa inactiva',
        modality: 'AIR',
        currency: 'USD',
        weightUnit: 'LB',
        ratePerLb: '9.00',
        minWeight: '0',
        roundUpWeight: false,
        isTaxable: false,
        taxRate: '0.1500',
        specialArticleFee: '0.00',
        isActive: false,
      },
    });
    created.tariffIds.push(inactive.id);
    const tariff = await prisma.tariff.create({
      data: {
        code,
        name: 'Tarifa prueba',
        modality: 'AIR',
        currency: 'USD',
        weightUnit: 'LB',
        ratePerLb: '6.50',
        minWeight: '0',
        roundUpWeight: false,
        isTaxable: true,
        taxRate: '15',
        specialArticleFee: '10.00',
        isActive: true,
      },
    });
    created.tariffIds.push(tariff.id);

    const response = await request(app)
      .get('/api/v1/tariffs')
      .set('Authorization', tokenFor(user, branchId));

    expect(response.status).toBe(200);
    const found = response.body.tariffs.find((item: { id: string }) => item.id === tariff.id);
    expect(found).toMatchObject({
      id: tariff.id,
      code,
      name: 'Tarifa prueba',
      modality: 'AIR',
      currency: 'USD',
      ratePerLb: '6.5000',
      isTaxable: true,
      isActive: true,
    });
    expect(Array.isArray(response.body.tariffs)).toBe(true);
    expect(response.body.tariffs.every((item: { isActive: boolean }) => item.isActive)).toBe(true);
    expect(response.body.tariffs.some((item: { id: string }) => item.id === inactive.id)).toBe(false);
    const codes = response.body.tariffs.map((item: { code: string }) => item.code);
    expect(codes).toEqual([...codes].sort());
    expect('taxExempt' in found).toBe(false);

    const adminResponse = await request(app)
      .get('/api/v1/tariffs')
      .set('Authorization', tokenFor(admin.user, admin.branchId));
    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.tariffs.some((item: { id: string }) => item.id === tariff.id)).toBe(true);
  });
});
