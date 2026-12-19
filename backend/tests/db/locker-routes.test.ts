import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'locker-routes-secret-0123456789-01234567';
const app = createApp({ prisma, jwtSecret: SECRET });
const created = { requestIds: [] as string[], userIds: [] as string[], branchIds: [] as string[] };
let originalSetting: boolean | null = null;

function suffix() { return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase(); }
function phone() { return `5058${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`; }
async function makeUser(role: UserRole, branchId: string) {
  const tag = suffix();
  const user = await prisma.user.create({ data: { username: `lk_${tag}`, email: `lk_${tag}@example.test`, passwordHash: 'not-used', fullName: 'Usuario lockers', role } });
  await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return user;
}
function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

afterEach(async () => {
  if (created.requestIds.length) await prisma.lockerRequest.deleteMany({ where: { id: { in: created.requestIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  if (originalSetting !== null) {
    await prisma.systemSetting.upsert({ where: { id: 'default' }, create: { id: 'default', autoLockerEnabled: originalSetting }, update: { autoLockerEnabled: originalSetting } });
    originalSetting = null;
  }
  created.requestIds = [];
  created.userIds = [];
  created.branchIds = [];
});
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('public locker request and admin handling', () => {
  it('registers a manual locker request, normalizes phone and avoids duplicates', async () => {
    const current = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    originalSetting = current?.autoLockerEnabled ?? false;
    await prisma.systemSetting.upsert({ where: { id: 'default' }, create: { id: 'default', autoLockerEnabled: false }, update: { autoLockerEnabled: false } });
    const rawPhone = phone();
    const createdResponse = await request(app).post('/api/v1/public/lockers').send({
      fullName: 'María López',
      phone: rawPhone.slice(3),
      email: 'maria@example.test',
      address: 'Barrio San Antonio, Jinotega',
    });
    expect(createdResponse.status).toBe(201);
    expect(createdResponse.body.request).toMatchObject({ fullName: 'María López', phone: rawPhone, status: 'PENDING_REVIEW' });
    expect(createdResponse.body.duplicated).toBe(false);
    created.requestIds.push(createdResponse.body.request.id);

    const duplicate = await request(app).post('/api/v1/public/lockers').send({ fullName: 'María López', phone: rawPhone, email: 'maria@example.test' });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.duplicated).toBe(true);
    expect(duplicate.body.request.id).toBe(createdResponse.body.request.id);

    const invalid = await request(app).post('/api/v1/public/lockers').send({ fullName: 'X', phone: '123' });
    expect(invalid.status).toBe(400);
    const badPhone = await request(app).post('/api/v1/public/lockers').send({ fullName: 'Cliente Prueba', phone: '12345678' });
    expect(badPhone.status).toBe(422);
    expect(badPhone.body.error).toBe('INVALID_PHONE');
  });

  it('marks requests as PENDING_PROVIDER when auto locker is enabled', async () => {
    const current = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    originalSetting = current?.autoLockerEnabled ?? false;
    await prisma.systemSetting.upsert({ where: { id: 'default' }, create: { id: 'default', autoLockerEnabled: true }, update: { autoLockerEnabled: true } });
    const response = await request(app).post('/api/v1/public/lockers').send({ fullName: 'Cliente Automático', phone: phone() });
    expect(response.status).toBe(201);
    expect(response.body.request.status).toBe('PENDING_PROVIDER');
    created.requestIds.push(response.body.request.id);
  });

  it('lists and processes locker requests with ADMIN/CAJERO roles and audit', async () => {
    const branch = await prisma.branch.create({
      data: { code: `LK${suffix()}`.slice(0, 12).toUpperCase(), name: 'Sucursal lockers', address: 'Dir', phone: '555-0407', latitude: '13.0911', longitude: '-86.0022' },
    });
    created.branchIds.push(branch.id);
    const cashier = await makeUser('CAJERO', branch.id);
    const operator = await makeUser('OPERADOR_BODEGA', branch.id);
    const response = await request(app).post('/api/v1/public/lockers').send({ fullName: 'Cliente Mostrador', phone: phone() });
    expect(response.status).toBe(201);
    const requestId = response.body.request.id as string;
    created.requestIds.push(requestId);

    const forbidden = await request(app).get('/api/v1/admin/locker-requests').set('Authorization', tokenFor(operator, branch.id));
    expect(forbidden.status).toBe(403);
    const list = await request(app).get('/api/v1/admin/locker-requests?status=PENDING_REVIEW').set('Authorization', tokenFor(cashier, branch.id));
    expect(list.status).toBe(200);
    expect(list.body.requests.some((row: { id: string }) => row.id === requestId)).toBe(true);
    const assigned = await request(app)
      .patch(`/api/v1/admin/locker-requests/${requestId}`)
      .set('Authorization', tokenFor(cashier, branch.id))
      .send({ status: 'ASSIGNED', boxNumber: 'BOX-123' });
    expect(assigned.status).toBe(200);
    expect(assigned.body.request).toMatchObject({ status: 'ASSIGNED', boxNumber: 'BOX-123' });
    const audit = await prisma.auditLog.findFirst({ where: { action: 'LOCKER_REQUEST_UPDATED', entityId: requestId } });
    expect(audit).not.toBeNull();
  });
});
