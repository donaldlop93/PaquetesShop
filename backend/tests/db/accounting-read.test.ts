import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool, pool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'accounting-read-secret-0123456789-01234567';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
}

async function makeBranch(tag: string) {
  const branch = await prisma.branch.create({
    data: {
      code: `A${suffix()}`.slice(0, 12).toUpperCase(),
      name: `Sucursal ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0400',
      latitude: 13.0911,
      longitude: -86.0022,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchIds: string[]) {
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `ar_${tag}_${id}`,
      email: `ar_${tag}_${id}@example.test`,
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
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function createEntry(auth: string, branchId: string, description: string, day: string) {
  const response = await request(app)
    .post('/api/v1/journal-entries')
    .set('Authorization', auth)
    .send({
      entryDate: `2097-03-${day}`,
      branchId,
      description,
      lines: [
        { accountCode: '1101.01', debitBase: '25.00' },
        { accountCode: '4101.02', creditBase: '25.00' },
      ],
    });
  expect(response.status).toBe(201);
  return response.body.journalEntry as { id: string; entryNumber: string };
}

async function cleanup() {
  if (created.branchIds.length) {
    const entries = await prisma.journalEntry.findMany({
      where: { branchId: { in: created.branchIds } },
      select: { id: true },
    });
    const entryIds = entries.map((entry) => entry.id);
    const client = await pool.connect();
    try {
      await client.query("SET session_replication_role = 'replica'");
      if (entryIds.length) {
        await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = ANY($1::text[])', [entryIds]);
        await client.query('DELETE FROM "AuditLog" WHERE "entityId" = ANY($1::text[])', [entryIds]);
      }
      await client.query('DELETE FROM "JournalEntry" WHERE "branchId" = ANY($1::text[])', [created.branchIds]);
      await client.query(
        `DELETE FROM "AccountingPeriod" p
         WHERE p."periodCode" = '2097-03'
           AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."periodCode" = p."periodCode")`,
      );
      await client.query("SET session_replication_role = 'origin'");
    } finally {
      client.release();
    }
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.branchIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.branchIds } } });
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    created.branchIds = [];
  }
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('accounting read endpoints', () => {
  it('requires authentication and accounting roles for accounts and journal lists', async () => {
    expect((await request(app).get('/api/v1/accounts')).status).toBe(401);
    expect((await request(app).get('/api/v1/journal-entries')).status).toBe(401);

    const branch = await makeBranch('rbac');
    const cashier = await makeUser('cashier', 'CAJERO', [branch.id]);
    const auth = tokenFor(cashier, branch.id);
    expect((await request(app).get('/api/v1/accounts').set('Authorization', auth)).status).toBe(403);
    expect((await request(app).get('/api/v1/journal-entries').set('Authorization', auth)).status).toBe(403);
  });

  it('lists accounts ordered by code for accountants', async () => {
    const branch = await makeBranch('accounts');
    const accountant = await makeUser('accounts', 'CONTADOR', [branch.id]);
    const response = await request(app)
      .get('/api/v1/accounts')
      .set('Authorization', tokenFor(accountant, branch.id));
    expect(response.status).toBe(200);
    expect(response.body.accounts.length).toBeGreaterThanOrEqual(34);
    const codes = response.body.accounts.map((account: { code: string }) => account.code);
    expect(codes).toEqual([...codes].sort());
    expect(response.body.accounts[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        code: expect.any(String),
        name: expect.any(String),
        type: expect.any(String),
        isPostable: expect.any(Boolean),
        isActive: expect.any(Boolean),
      }),
    );
  });

  it('lists journal entries scoped by branch with lines and pagination', async () => {
    const branchA = await makeBranch('listA');
    const branchB = await makeBranch('listB');
    const branchC = await makeBranch('listC');
    const accountant = await makeUser('list', 'CONTADOR', [branchA.id, branchB.id]);
    const auth = tokenFor(accountant, branchA.id);

    const first = await createEntry(auth, branchA.id, 'Asiento A1', '01');
    const second = await createEntry(auth, branchA.id, 'Asiento A2', '02');
    const other = await createEntry(auth, branchB.id, 'Asiento B1', '03');

    const all = await request(app).get('/api/v1/journal-entries').set('Authorization', auth);
    expect(all.status).toBe(200);
    expect(all.body.journalEntries.map((entry: { id: string }) => entry.id)).toEqual([
      other.id,
      second.id,
      first.id,
    ]);
    expect(all.body.pagination).toEqual({ page: 1, limit: 20, total: 3, pages: 1 });
    expect(all.body.journalEntries[1].lines).toHaveLength(2);
    expect(all.body.journalEntries[1].lines[0]).toEqual(
      expect.objectContaining({
        accountCode: '1101.01',
        accountName: expect.any(String),
        debitBase: '25.00',
        creditBase: '0.00',
      }),
    );

    const filtered = await request(app)
      .get(`/api/v1/journal-entries?branchId=${branchA.id}&page=2&limit=1`)
      .set('Authorization', auth);
    expect(filtered.status).toBe(200);
    expect(filtered.body.journalEntries).toHaveLength(1);
    expect(filtered.body.journalEntries[0].id).toBe(first.id);
    expect(filtered.body.pagination).toEqual({ page: 2, limit: 1, total: 2, pages: 2 });

    const forbidden = await request(app)
      .get(`/api/v1/journal-entries?branchId=${branchC.id}`)
      .set('Authorization', auth);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('BRANCH_FORBIDDEN');
  });
});
