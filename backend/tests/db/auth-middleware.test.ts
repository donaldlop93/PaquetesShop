import express from 'express';
import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { requireAuth, requireRole } from '../../src/middleware/auth';
import { signAccessToken } from '../../src/lib/jwt';
import { writeAuditLog } from '../../src/services/audit.service';
import { errorHandler } from '../../src/http/errors';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'middleware-test-secret-0123456789-0123456789';

const created = { userIds: [] as string[], branchIds: [] as string[], auditIds: [] as string[] };

async function makeBranch(tag: string, active = true) {
  const id = `mw-br-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const branch = await prisma.branch.create({
    data: {
      id,
      code: `MW${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
      name: `Sucursal ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0101',
      latitude: 13.0911,
      longitude: -86.0022,
      active,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchIds: string[], isActive = true) {
  const id = `mw-us-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const user = await prisma.user.create({
    data: {
      id,
      username: `mw_${tag}_${Math.random().toString(36).slice(2, 7)}`,
      email: `mw_${tag}_${Math.random().toString(36).slice(2, 7)}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
      isActive,
    },
  });
  for (const branchId of branchIds) {
    await prisma.userBranch.create({ data: { userId: id, branchId } });
  }
  created.userIds.push(user.id);
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string, expiresIn: string | number = '1h') {
  return signAccessToken(
    { userId: user.id, role: user.role, branchId, employeeId: null },
    SECRET,
    expiresIn,
  );
}

function makeApp() {
  const app = express();
  app.use(express.json());
  app.get('/protected', requireAuth(prisma, SECRET), (req, res) => {
    res.json({ auth: req.auth });
  });
  app.get('/admin', requireAuth(prisma, SECRET), requireRole('ADMIN'), (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  if (created.auditIds.length) {
    await prisma.auditLog.deleteMany({ where: { id: { in: created.auditIds } } });
    created.auditIds = [];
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
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('auth middleware and branch access', () => {
  it('accepts a valid token for an active user assigned to the branch', async () => {
    const branch = await makeBranch('ok');
    const user = await makeUser('ok', 'CAJERO', [branch.id]);
    const response = await request(makeApp())
      .get('/protected')
      .set('Authorization', `Bearer ${tokenFor(user, branch.id)}`);
    expect(response.status).toBe(200);
    expect(response.body.auth).toMatchObject({
      userId: user.id,
      role: 'CAJERO',
      branchId: branch.id,
      branchIds: [branch.id],
    });
  });

  it('rejects missing, malformed and expired tokens', async () => {
    const branch = await makeBranch('tok');
    const user = await makeUser('tok', 'CAJERO', [branch.id]);
    const app = makeApp();
    expect((await request(app).get('/protected')).status).toBe(401);
    expect((await request(app).get('/protected').set('Authorization', 'Bearer nope')).status).toBe(401);
    const expired = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${tokenFor(user, branch.id, -10)}`);
    expect(expired.status).toBe(401);
  });

  it('rejects a token when the user is deactivated after login', async () => {
    const branch = await makeBranch('inact');
    const user = await makeUser('inact', 'CAJERO', [branch.id]);
    const token = tokenFor(user, branch.id);
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    const response = await request(makeApp()).get('/protected').set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(401);
  });

  it('rejects a token when the user loses access to the branch', async () => {
    const branchA = await makeBranch('ua');
    const branchB = await makeBranch('ub');
    const user = await makeUser('revoke', 'CAJERO', [branchA.id, branchB.id]);
    const token = tokenFor(user, branchB.id);
    await prisma.userBranch.deleteMany({ where: { userId: user.id, branchId: branchB.id } });
    const response = await request(makeApp()).get('/protected').set('Authorization', `Bearer ${token}`);
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'UNAUTHENTICATED' });
  });

  it('enforces requireRole and lets ADMIN operate any active branch', async () => {
    const branchA = await makeBranch('ra');
    const branchB = await makeBranch('rb');
    const cashier = await makeUser('cashier', 'CAJERO', [branchA.id]);
    const admin = await makeUser('admin', 'ADMIN', [branchA.id]);
    const app = makeApp();
    const forbidden = await request(app)
      .get('/admin')
      .set('Authorization', `Bearer ${tokenFor(cashier, branchA.id)}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: 'FORBIDDEN' });
    const ok = await request(app)
      .get('/admin')
      .set('Authorization', `Bearer ${tokenFor(admin, branchB.id)}`);
    expect(ok.status).toBe(200);
    const notAssigned = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${tokenFor(cashier, branchB.id)}`);
    expect(notAssigned.status).toBe(401);
    expect(notAssigned.body).toEqual({ error: 'UNAUTHENTICATED' });
  });

  it('rejects deactivated branches', async () => {
    const branch = await makeBranch('dead', false);
    const admin = await makeUser('deadadmin', 'ADMIN', []);
    const response = await request(makeApp())
      .get('/protected')
      .set('Authorization', `Bearer ${tokenFor(admin, branch.id)}`);
    expect(response.status).toBe(401);
  });

  it('writes an audit log row without secrets', async () => {
    const branch = await makeBranch('audit');
    const user = await makeUser('audit', 'ADMIN', [branch.id]);
    await writeAuditLog(prisma, {
      userId: user.id,
      action: 'TEST_ACTION',
      entityType: 'User',
      entityId: user.id,
      metadata: { note: 'safe' },
      ipAddress: '127.0.0.1',
    });
    const logs = await prisma.auditLog.findMany({ where: { userId: user.id, action: 'TEST_ACTION' } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ entityType: 'User', entityId: user.id, ipAddress: '127.0.0.1' });
    expect(logs[0].metadata).toEqual({ note: 'safe' });
    created.auditIds.push(logs[0].id);
  });
});
