import bcrypt from 'bcryptjs';
import { PrismaClient, type UserRole } from '@prisma/client';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'routes-test-secret-0123456789-0123456789-0123';
const PASSWORD = 'ClaveSegura123!';

const created = { userIds: [] as string[], branchIds: [] as string[] };

async function makeBranch(tag: string, isMain = false) {
  const id = `ar-br-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const branch = await prisma.branch.create({
    data: {
      id,
      code: `AR${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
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

async function makeUser(tag: string, role: UserRole, branchIds: string[], isActive = true, password = PASSWORD) {
  const id = `ar-us-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const suffix = Math.random().toString(36).slice(2, 8);
  const user = await prisma.user.create({
    data: {
      id,
      username: `ar_${tag}_${suffix}`,
      email: `ar_${tag}_${suffix}@example.test`,
      passwordHash: await bcrypt.hash(password, 4),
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

function app() {
  return createApp({ prisma, jwtSecret: SECRET, jwtExpiresIn: '8h' });
}

afterEach(async () => {
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.branchIds.length) {
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    created.branchIds = [];
  }
});

beforeAll(async () => prisma.$connect());
afterAll(async () => prisma.$disconnect());

describe('auth routes', () => {
  it('logs in by email and username without exposing password data', async () => {
    const branch = await makeBranch('login');
    const user = await makeUser('login', 'CAJERO', [branch.id]);

    for (const identifier of [user.email, user.username]) {
      const response = await request(app())
        .post('/api/v1/auth/login')
        .send({ identifier, password: PASSWORD });
      expect(response.status).toBe(200);
      expect(typeof response.body.token).toBe('string');
      expect(response.body.token.split('.')).toHaveLength(3);
      expect(response.body.user).toMatchObject({ id: user.id, role: 'CAJERO', email: user.email });
      expect(JSON.stringify(response.body)).not.toContain('passwordHash');
      expect(JSON.stringify(response.body)).not.toContain(PASSWORD);
      expect(response.body.branches).toEqual([
        { id: branch.id, code: branch.code, name: branch.name, active: true, isMain: false },
      ]);
    }
  });

  it('returns the same generic 401 for wrong password, unknown user and inactive user', async () => {
    const branch = await makeBranch('bad');
    const user = await makeUser('bad', 'CAJERO', [branch.id]);
    const inactive = await makeUser('inactive', 'CAJERO', [branch.id], false);

    const wrong = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: user.email, password: 'OtraClave123!' });
    const unknown = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: 'nadie@example.test', password: PASSWORD });
    const disabled = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: inactive.email, password: PASSWORD });

    for (const response of [wrong, unknown, disabled]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: 'CREDENTIALS_INVALID' });
    }
  });

  it('validates requested branch and selects an allowed branch by default', async () => {
    const branchA = await makeBranch('ba');
    const branchB = await makeBranch('bb');
    const cashier = await makeUser('cash', 'CAJERO', [branchA.id]);
    const admin = await makeUser('admin', 'ADMIN', []);

    const forbidden = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: cashier.email, password: PASSWORD, branchId: branchB.id });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: 'BRANCH_FORBIDDEN' });

    const own = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: cashier.email, password: PASSWORD });
    expect(own.status).toBe(200);
    expect(own.body.branches.map((b: { id: string }) => b.id)).toEqual([branchA.id]);

    const adminLogin = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: admin.email, password: PASSWORD, branchId: branchB.id });
    expect(adminLogin.status).toBe(200);
    const claims = JSON.parse(Buffer.from(adminLogin.body.token.split('.')[1], 'base64url').toString());
    expect(claims.branchId).toBe(branchB.id);
    expect(claims.role).toBe('ADMIN');
  });

  it('returns current profile and branches with /auth/me', async () => {
    const branch = await makeBranch('me');
    const user = await makeUser('me', 'CONTADOR', [branch.id]);
    const login = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: user.email, password: PASSWORD });
    const token = login.body.token;

    const me = await request(app()).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ id: user.id, role: 'CONTADOR' });
    expect(me.body.activeBranchId).toBe(branch.id);
    expect(me.body.branches.map((b: { id: string }) => b.id)).toEqual([branch.id]);

    const noToken = await request(app()).get('/api/v1/auth/me');
    expect(noToken.status).toBe(401);
  });

  it('updates lastLoginAt and writes an audit row on successful login', async () => {
    const branch = await makeBranch('audit');
    const user = await makeUser('audit', 'ADMIN', [branch.id]);
    const response = await request(app())
      .post('/api/v1/auth/login')
      .send({ identifier: user.email, password: PASSWORD });
    expect(response.status).toBe(200);
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.lastLoginAt).not.toBeNull();
    const logs = await prisma.auditLog.findMany({ where: { userId: user.id, action: 'AUTH_LOGIN' } });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs[0].metadata)).not.toContain(PASSWORD);
  });

  it('rate limits login to 10 attempts per 15 minutes per IP', async () => {
    const branch = await makeBranch('rate');
    const user = await makeUser('rate', 'CAJERO', [branch.id]);
    const instance = app();
    for (let i = 0; i < 10; i += 1) {
      const response = await request(instance)
        .post('/api/v1/auth/login')
        .send({ identifier: user.email, password: 'Incorrecta123!' });
      expect(response.status).toBe(401);
    }
    const eleventh = await request(instance)
      .post('/api/v1/auth/login')
      .send({ identifier: user.email, password: PASSWORD });
    expect(eleventh.status).toBe(429);
    expect(eleventh.body).toEqual({ error: 'TOO_MANY_REQUESTS' });
  });

  it('rejects malformed login payloads with 400 VALIDATION_ERROR', async () => {
    const response = await request(app()).post('/api/v1/auth/login').send({ identifier: '', password: '' });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('VALIDATION_ERROR');
  });
});
