import request from 'supertest';
import bcrypt from 'bcryptjs';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'user-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
  deactivatedOtherAdminIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeBranch(tag: string, active = true) {
  const branch = await prisma.branch.create({
    data: {
      code: `U${suffix()}`.slice(0, 12).toUpperCase(),
      name: `Sucursal ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0103',
      latitude: 13.0911,
      longitude: -86.0022,
      active,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchIds: string[], password = 'Password1234!') {
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `us_${tag}_${id}`,
      email: `us_${tag}_${id}@example.test`,
      passwordHash: await bcrypt.hash(password, 10),
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  for (const branchId of branchIds) {
    await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  }
  created.userIds.push(user.id);
  return { ...user, password };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken(
    { userId: user.id, role: user.role, branchId, employeeId: null },
    SECRET,
    '1h',
  )}`;
}

async function restoreOtherAdmins() {
  if (created.deactivatedOtherAdminIds.length) {
    await prisma.user.updateMany({
      where: { id: { in: created.deactivatedOtherAdminIds } },
      data: { isActive: true },
    });
    created.deactivatedOtherAdminIds = [];
  }
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await restoreOtherAdmins();
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.branchIds.length) {
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    created.branchIds = [];
  }
});

afterAll(async () => {
  await restoreOtherAdmins();
  await prisma.$disconnect();
});

describe('admin user management routes', () => {
  it('lets ADMIN create a user with branches and never exposes passwordHash', async () => {
    const branch = await makeBranch('create');
    const admin = await makeUser('admin', 'ADMIN', [branch.id]);
    const username = `new_${suffix()}`;
    const email = `${username}@example.test`;
    const createdResponse = await request(app)
      .post('/api/v1/users')
      .set('Authorization', tokenFor(admin, branch.id))
      .send({ username, email, fullName: 'Nuevo Cajero', role: 'CAJERO', password: 'NuevaClave123!', branchIds: [branch.id] });
    expect(createdResponse.status).toBe(201);
    expect(createdResponse.body.user).toMatchObject({ username, email, role: 'CAJERO', isActive: true });
    expect(createdResponse.body.user.passwordHash).toBeUndefined();
    created.userIds.push(createdResponse.body.user.id);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ identifier: email, password: 'NuevaClave123!', branchId: branch.id });
    expect(login.status).toBe(200);

    const list = await request(app)
      .get('/api/v1/users')
      .set('Authorization', tokenFor(admin, branch.id));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('passwordHash');
    expect(list.body.users.some((u: { id: string }) => u.id === createdResponse.body.user.id)).toBe(true);
  });

  it('forbids non-admin roles from user management endpoints', async () => {
    const branch = await makeBranch('rbac');
    const cashier = await makeUser('cashier', 'CAJERO', [branch.id]);
    const auth = tokenFor(cashier, branch.id);
    expect((await request(app).get('/api/v1/users').set('Authorization', auth)).status).toBe(403);
    expect(
      (
        await request(app).post('/api/v1/users').set('Authorization', auth).send({
          username: 'blocked', email: 'blocked@example.test', fullName: 'Blocked', role: 'CAJERO', password: 'Password1234!', branchIds: [branch.id],
        })
      ).status,
    ).toBe(403);
    expect((await request(app).patch(`/api/v1/users/${cashier.id}`).set('Authorization', auth).send({ fullName: 'X' })).status).toBe(403);
    expect((await request(app).post(`/api/v1/users/${cashier.id}/reset-password`).set('Authorization', auth).send({ password: 'OtraClave123!' })).status).toBe(403);
  });

  it('rejects duplicated identity and invalid branches', async () => {
    const branch = await makeBranch('valid');
    const inactive = await makeBranch('inactive', false);
    const admin = await makeUser('admin2', 'ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    const duplicate = await request(app).post('/api/v1/users').set('Authorization', auth).send({
      username: admin.username, email: `other_${suffix()}@example.test`, fullName: 'Duplicado', role: 'CAJERO', password: 'Password1234!', branchIds: [branch.id],
    });
    expect(duplicate.status).toBe(409);

    const badBranch = await request(app).post('/api/v1/users').set('Authorization', auth).send({
      username: `bad_${suffix()}`, email: `bad_${suffix()}@example.test`, fullName: 'Sucursal mala', role: 'CAJERO', password: 'Password1234!', branchIds: ['missing-branch-id'],
    });
    expect(badBranch.status).toBe(422);

    const inactiveBranch = await request(app).post('/api/v1/users').set('Authorization', auth).send({
      username: `inact_${suffix()}`, email: `inact_${suffix()}@example.test`, fullName: 'Sucursal inactiva', role: 'CAJERO', password: 'Password1234!', branchIds: [inactive.id],
    });
    expect(inactiveBranch.status).toBe(422);
  });

  it('updates branch assignments and blocks login on removed branches', async () => {
    const branchA = await makeBranch('A');
    const branchB = await makeBranch('B');
    const admin = await makeUser('admin3', 'ADMIN', [branchA.id]);
    const target = await makeUser('target', 'CAJERO', [branchA.id, branchB.id]);
    const response = await request(app)
      .patch(`/api/v1/users/${target.id}`)
      .set('Authorization', tokenFor(admin, branchA.id))
      .send({ branchIds: [branchB.id] });
    expect(response.status).toBe(200);
    expect(response.body.user.branches.map((b: { id: string }) => b.id)).toEqual([branchB.id]);
    const removed = await request(app).post('/api/v1/auth/login').send({
      identifier: target.email, password: target.password, branchId: branchA.id,
    });
    expect(removed.status).toBe(403);
    const allowed = await request(app).post('/api/v1/auth/login').send({
      identifier: target.email, password: target.password, branchId: branchB.id,
    });
    expect(allowed.status).toBe(200);
  });

  it('protects the last active admin and forbids self-deactivation', async () => {
    const branch = await makeBranch('lastadmin');
    const otherAdmins = await prisma.user.findMany({
      where: { role: 'ADMIN', isActive: true },
      select: { id: true },
    });
    if (otherAdmins.length) {
      const ids = otherAdmins.map((u) => u.id);
      await prisma.user.updateMany({ where: { id: { in: ids } }, data: { isActive: false } });
      created.deactivatedOtherAdminIds = ids;
    }
    const admin = await makeUser('onlyadmin', 'ADMIN', [branch.id]);
    const self = await request(app)
      .patch(`/api/v1/users/${admin.id}`)
      .set('Authorization', tokenFor(admin, branch.id))
      .send({ isActive: false });
    expect(self.status).toBe(422);
    const secondAdmin = await makeUser('adminhelper', 'ADMIN', [branch.id]);
    const demoteHelper = await request(app)
      .patch(`/api/v1/users/${secondAdmin.id}`)
      .set('Authorization', tokenFor(secondAdmin, branch.id))
      .send({ role: 'CAJERO' });
    expect(demoteHelper.status).toBe(200);
    const demoteLast = await request(app)
      .patch(`/api/v1/users/${admin.id}`)
      .set('Authorization', tokenFor(admin, branch.id))
      .send({ role: 'CAJERO' });
    expect(demoteLast.status).toBe(422);
  });

  it('resets a password with audit and invalidates the old credential', async () => {
    const branch = await makeBranch('reset');
    const admin = await makeUser('admin4', 'ADMIN', [branch.id]);
    const target = await makeUser('resetuser', 'CAJERO', [branch.id], 'ViejaClave123!');
    const existingSessionToken = tokenFor(target, branch.id);
    expect(
      (await request(app).get('/api/v1/auth/me').set('Authorization', existingSessionToken)).status,
    ).toBe(200);
    const response = await request(app)
      .post(`/api/v1/users/${target.id}/reset-password`)
      .set('Authorization', tokenFor(admin, branch.id))
      .send({ password: 'NuevaClave456!' });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    const reusedOldSession = await request(app).get('/api/v1/auth/me').set('Authorization', existingSessionToken);
    expect(reusedOldSession.status).toBe(401);
    const oldLogin = await request(app).post('/api/v1/auth/login').send({ identifier: target.email, password: 'ViejaClave123!' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post('/api/v1/auth/login').send({ identifier: target.email, password: 'NuevaClave456!' });
    expect(newLogin.status).toBe(200);
    const audits = await prisma.auditLog.findMany({ where: { action: 'USER_PASSWORD_RESET', entityId: target.id } });
    expect(audits.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(audits)).not.toContain('NuevaClave456!');
  });
});
