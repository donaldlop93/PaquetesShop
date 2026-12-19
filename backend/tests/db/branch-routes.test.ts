import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'branch-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
  originalMainIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeBranch(tag: string, isMain = false) {
  const code = `T${suffix()}`.slice(0, 12).toUpperCase();
  const branch = await prisma.branch.create({
    data: {
      code,
      name: `Sucursal ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0102',
      latitude: 13.0911,
      longitude: -86.0022,
      isMain,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchIds: string[]) {
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `br_${tag}_${id}`,
      email: `br_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  for (const branchId of branchIds) {
    await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  }
  created.userIds.push(user.id);
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken(
    { userId: user.id, role: user.role, branchId, employeeId: null },
    SECRET,
    '1h',
  )}`;
}

beforeAll(async () => {
  await prisma.$connect();
  const mains = await prisma.branch.findMany({ where: { isMain: true }, select: { id: true } });
  created.originalMainIds = mains.map((branch) => branch.id);
});

afterEach(async () => {
  if (created.branchIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.branchIds } } });
    await prisma.branch.updateMany({ where: { id: { in: created.branchIds } }, data: { isMain: false } });
  }
  if (created.userIds.length) {
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.branchIds.length) {
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    created.branchIds = [];
  }
  if (created.originalMainIds.length) {
    await prisma.branch.updateMany({
      where: { id: created.originalMainIds[0] },
      data: { isMain: true },
    });
  }
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('branch routes', () => {
  it('lists all branches for ADMIN and only assigned branches for other roles', async () => {
    const branchA = await makeBranch('listA');
    const branchB = await makeBranch('listB');
    const admin = await makeUser('listadmin', 'ADMIN', [branchA.id]);
    const cashier = await makeUser('listcash', 'CAJERO', [branchA.id]);

    const adminRes = await request(app).get('/api/v1/branches').set('Authorization', tokenFor(admin, branchA.id));
    expect(adminRes.status).toBe(200);
    const adminIds = adminRes.body.branches.map((branch: { id: string }) => branch.id);
    expect(adminIds).toEqual(expect.arrayContaining([branchA.id, branchB.id]));

    const cashierRes = await request(app)
      .get('/api/v1/branches')
      .set('Authorization', tokenFor(cashier, branchA.id));
    expect(cashierRes.status).toBe(200);
    expect(cashierRes.body.branches.map((branch: { id: string }) => branch.id)).toEqual([branchA.id]);
  });

  it('forbids non-admin branch creation and updates', async () => {
    const branch = await makeBranch('forbid');
    const cashier = await makeUser('forbid', 'CAJERO', [branch.id]);
    const headers = { Authorization: tokenFor(cashier, branch.id) };
    const createRes = await request(app).post('/api/v1/branches').set(headers).send({
      code: 'NEW1',
      name: 'Nueva',
      address: 'Dir',
      phone: '555',
      latitude: 13.09,
      longitude: -86.0,
    });
    expect(createRes.status).toBe(403);
    const patchRes = await request(app)
      .patch(`/api/v1/branches/${branch.id}`)
      .set(headers)
      .send({ name: 'Cambio' });
    expect(patchRes.status).toBe(403);
  });

  it('gets own branch, forbids other branch and returns 404 for unknown', async () => {
    const branchA = await makeBranch('getA');
    const branchB = await makeBranch('getB');
    const admin = await makeUser('getadmin', 'ADMIN', [branchA.id]);
    const cashier = await makeUser('getcash', 'CAJERO', [branchA.id]);
    const own = await request(app)
      .get(`/api/v1/branches/${branchA.id}`)
      .set('Authorization', tokenFor(cashier, branchA.id));
    expect(own.status).toBe(200);
    expect(own.body.branch).toMatchObject({ id: branchA.id, code: branchA.code });
    const other = await request(app)
      .get(`/api/v1/branches/${branchB.id}`)
      .set('Authorization', tokenFor(cashier, branchA.id));
    expect(other.status).toBe(403);
    const missing = await request(app)
      .get('/api/v1/branches/does-not-exist')
      .set('Authorization', tokenFor(admin, branchA.id));
    expect(missing.status).toBe(404);
  });

  it('creates a branch and rejects duplicate codes', async () => {
    const branch = await makeBranch('createbase');
    const admin = await makeUser('createadmin', 'ADMIN', [branch.id]);
    const headers = { Authorization: tokenFor(admin, branch.id) };
    const code = `C${suffix()}`.toUpperCase().slice(0, 12);
    const res = await request(app).post('/api/v1/branches').set(headers).send({
      code: code.toLowerCase(),
      name: 'Sucursal Nueva',
      address: 'Calle 1',
      phone: '555-0199',
      latitude: 13.1,
      longitude: -86.1,
      geofenceRadiusM: 150,
    });
    expect(res.status).toBe(201);
    expect(res.body.branch).toMatchObject({ code, name: 'Sucursal Nueva', active: true, isMain: false });
    created.branchIds.push(res.body.branch.id);

    const duplicate = await request(app).post('/api/v1/branches').set(headers).send({
      code,
      name: 'Otra',
      address: 'Calle 2',
      phone: '555-0200',
      latitude: 13.1,
      longitude: -86.1,
    });
    expect(duplicate.status).toBe(409);
  });

  it('keeps a single main branch and records audit on update', async () => {
    const base = await makeBranch('mainbase');
    const other = await makeBranch('mainother');
    const admin = await makeUser('mainadmin', 'ADMIN', [base.id]);
    const headers = { Authorization: tokenFor(admin, base.id) };

    const setMain = await request(app)
      .patch(`/api/v1/branches/${base.id}`)
      .set(headers)
      .send({ isMain: true });
    expect(setMain.status).toBe(200);
    const secondMain = await request(app)
      .patch(`/api/v1/branches/${other.id}`)
      .set(headers)
      .send({ isMain: true });
    expect(secondMain.status).toBe(200);
    const mains = await prisma.branch.findMany({ where: { isMain: true } });
    expect(mains.map((branch) => branch.id)).toEqual([other.id]);

    const deactivateOld = await request(app)
      .patch(`/api/v1/branches/${base.id}`)
      .set(headers)
      .send({ active: false });
    expect(deactivateOld.status).toBe(200);
    expect(deactivateOld.body.branch.active).toBe(false);

    const logs = await prisma.auditLog.findMany({
      where: { action: 'BRANCH_UPDATED', entityId: { in: [base.id, other.id] } },
    });
    expect(logs.length).toBeGreaterThanOrEqual(2);
    expect(logs.every((log) => log.userId === admin.id)).toBe(true);
  });

  it('refuses deactivating the main branch and clearing isMain directly', async () => {
    const main = await makeBranch('guardmain');
    const admin = await makeUser('guardadmin', 'ADMIN', [main.id]);
    const headers = { Authorization: tokenFor(admin, main.id) };
    await request(app).patch(`/api/v1/branches/${main.id}`).set(headers).send({ isMain: true });

    const deactivate = await request(app)
      .patch(`/api/v1/branches/${main.id}`)
      .set(headers)
      .send({ active: false });
    expect(deactivate.status).toBe(422);
    expect(deactivate.body).toEqual({ error: 'MAIN_BRANCH_REQUIRED' });

    const unset = await request(app)
      .patch(`/api/v1/branches/${main.id}`)
      .set(headers)
      .send({ isMain: false });
    expect(unset.status).toBe(422);

    const combined = await request(app)
      .patch(`/api/v1/branches/${main.id}`)
      .set(headers)
      .send({ isMain: true, active: false });
    expect(combined.status).toBe(422);
  });
});
