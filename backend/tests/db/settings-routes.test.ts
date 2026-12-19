import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'settings-routes-secret-0123456789-0123456';
const app = createApp({ prisma, jwtSecret: SECRET });
const created = { branchIds: [] as string[], userIds: [] as string[] };
let original: { autoLockerEnabled: boolean; cargotrackSyncEnabled: boolean } | null = null;

function suffix() { return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase(); }
async function makeUser(role: UserRole, branchId: string) {
  const tag = suffix();
  const user = await prisma.user.create({ data: { username: `st_${tag}`, email: `st_${tag}@example.test`, passwordHash: 'not-used', fullName: 'Usuario settings', role } });
  await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return user;
}
function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

afterEach(async () => {
  if (original) {
    await prisma.systemSetting.upsert({
      where: { id: 'default' },
      create: { id: 'default', ...original },
      update: { ...original, updatedById: null },
    });
    original = null;
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.userIds = [];
  created.branchIds = [];
});
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('admin system settings', () => {
  it('reads and updates autoLockerEnabled and cargotrackSyncEnabled with audit', async () => {
    const branch = await prisma.branch.create({
      data: { code: `ST${suffix()}`.slice(0, 12).toUpperCase(), name: 'Sucursal settings', address: 'Dir', phone: '555-0405', latitude: '13.0911', longitude: '-86.0022' },
    });
    created.branchIds.push(branch.id);
    const admin = await makeUser('ADMIN', branch.id);
    const auth = tokenFor(admin, branch.id);
    const current = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    original = { autoLockerEnabled: current?.autoLockerEnabled ?? false, cargotrackSyncEnabled: current?.cargotrackSyncEnabled ?? true };

    const get = await request(app).get('/api/v1/admin/settings').set('Authorization', auth);
    expect(get.status).toBe(200);
    expect(get.body.settings).toMatchObject({ autoLockerEnabled: original.autoLockerEnabled, cargotrackSyncEnabled: original.cargotrackSyncEnabled });

    const patch = await request(app).patch('/api/v1/admin/settings').set('Authorization', auth).send({ autoLockerEnabled: !original.autoLockerEnabled, cargotrackSyncEnabled: false });
    expect(patch.status).toBe(200);
    expect(patch.body.settings).toMatchObject({ autoLockerEnabled: !original.autoLockerEnabled, cargotrackSyncEnabled: false, updatedById: admin.id });
    const stored = await prisma.systemSetting.findUniqueOrThrow({ where: { id: 'default' } });
    expect(stored.autoLockerEnabled).toBe(!original.autoLockerEnabled);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'SETTINGS_UPDATED', userId: admin.id } });
    expect(audit).not.toBeNull();
    expect((audit?.metadata as { after?: { cargotrackSyncEnabled?: boolean } })?.after?.cargotrackSyncEnabled).toBe(false);
  });

  it('forbids non-admin and rejects empty updates', async () => {
    const branch = await prisma.branch.create({
      data: { code: `SQ${suffix()}`.slice(0, 12).toUpperCase(), name: 'Sucursal settings 2', address: 'Dir', phone: '555-0406', latitude: '13.0911', longitude: '-86.0022' },
    });
    created.branchIds.push(branch.id);
    const cashier = await makeUser('CAJERO', branch.id);
    const admin = await makeUser('ADMIN', branch.id);
    const forbidden = await request(app).get('/api/v1/admin/settings').set('Authorization', tokenFor(cashier, branch.id));
    expect(forbidden.status).toBe(403);
    const empty = await request(app).patch('/api/v1/admin/settings').set('Authorization', tokenFor(admin, branch.id)).send({});
    expect(empty.status).toBe(400);
  });
});
