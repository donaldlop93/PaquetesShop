import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { pool, closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'journal-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

async function makeBranch(tag: string) {
  const branch = await prisma.branch.create({
    data: {
      code: `J${suffix()}`.slice(0, 12).toUpperCase(),
      name: `Sucursal ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0300',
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
      username: `jr_${tag}_${id}`,
      email: `jr_${tag}_${id}@example.test`,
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

async function ensureAccounts() {
  const accounts = [
    { code: '1101.01', name: 'Caja General NIO', type: 'ASSET' as const },
    { code: '4101.02', name: 'Ingresos Flete', type: 'REVENUE' as const },
    { code: '5301.02', name: 'Ajuste por Redondeo', type: 'EXPENSE' as const },
  ];
  for (const account of accounts) {
    await prisma.account.upsert({
      where: { code: account.code },
      update: {},
      create: { ...account, isPostable: true, isActive: true },
    });
  }
}

async function cleanup() {
  const branchEntries = created.branchIds.length
    ? await prisma.journalEntry.findMany({
        where: { branchId: { in: created.branchIds } },
        select: { id: true },
      })
    : [];
  const entryIds = branchEntries.map((entry) => entry.id);
  const client = await pool.connect();
  try {
    await client.query("SET session_replication_role = 'replica'");
    if (entryIds.length) {
      await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = ANY($1::text[])', [entryIds]);
      await client.query('DELETE FROM "AuditLog" WHERE "entityId" = ANY($1::text[])', [entryIds]);
    }
    if (created.branchIds.length) {
      await client.query('DELETE FROM "JournalEntry" WHERE "branchId" = ANY($1::text[])', [created.branchIds]);
      await client.query(
        `DELETE FROM "AccountingPeriod" p
         WHERE p."periodCode" LIKE '2098-%'
           AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."periodCode" = p."periodCode")`,
      );
    }
    await client.query("SET session_replication_role = 'origin'");
  } finally {
    client.release();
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

beforeAll(async () => {
  await prisma.$connect();
  await ensureAccounts();
});

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

const validBody = (branchId: string, tag: string) => ({
  entryDate: '2098-01-10',
  branchId,
  description: `Asiento manual ${tag}`,
  lines: [
    { accountCode: '1101.01', debitBase: '50.00' },
    { accountCode: '4101.02', creditBase: '50.00' },
  ],
});

describe('journal entry routes', () => {
  it('allows CONTADOR to create and read an entry for an assigned branch', async () => {
    const branch = await makeBranch('create');
    const accountant = await makeUser('accountant', 'CONTADOR', [branch.id]);
    const auth = tokenFor(accountant, branch.id);

    const createdResponse = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', auth)
      .send(validBody(branch.id, 'create'));
    expect(createdResponse.status).toBe(201);
    expect(createdResponse.body.journalEntry).toMatchObject({
      branchId: branch.id,
      sourceModule: 'MANUAL',
      status: 'POSTED',
      periodCode: '2098-01',
    });
    expect(createdResponse.body.journalEntry.lines).toHaveLength(2);

    const id = createdResponse.body.journalEntry.id;
    const fetch = await request(app).get(`/api/v1/journal-entries/${id}`).set('Authorization', auth);
    expect(fetch.status).toBe(200);
    expect(fetch.body.journalEntry.id).toBe(id);
    expect(fetch.body.journalEntry.lines[0]).toHaveProperty('accountCode');
  });

  it('forbids non-accounting roles from journal endpoints', async () => {
    const branch = await makeBranch('rbac');
    const cashier = await makeUser('cashier', 'CAJERO', [branch.id]);
    const operator = await makeUser('operator', 'OPERADOR_BODEGA', [branch.id]);
    for (const user of [cashier, operator]) {
      const auth = tokenFor(user, branch.id);
      const post = await request(app).post('/api/v1/journal-entries').set('Authorization', auth).send(validBody(branch.id, 'x'));
      expect(post.status).toBe(403);
      const reverse = await request(app).post('/api/v1/journal-entries/any/reverse').set('Authorization', auth).send({});
      expect(reverse.status).toBe(403);
      const get = await request(app).get('/api/v1/journal-entries/any').set('Authorization', auth);
      expect(get.status).toBe(403);
    }
  });

  it('enforces branch access for non-admin accountants and allows ADMIN on any active branch', async () => {
    const branchA = await makeBranch('a');
    const branchB = await makeBranch('b');
    const accountant = await makeUser('scoped', 'CONTADOR', [branchA.id]);
    const admin = await makeUser('admin', 'ADMIN', [branchA.id]);

    const forbidden = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', tokenFor(accountant, branchA.id))
      .send(validBody(branchB.id, 'forbidden'));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('BRANCH_FORBIDDEN');

    const allowed = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', tokenFor(admin, branchB.id))
      .send(validBody(branchB.id, 'admin'));
    expect(allowed.status).toBe(201);
    expect(allowed.body.journalEntry.branchId).toBe(branchB.id);
  });

  it('validates body, reports unbalanced entries and missing entries', async () => {
    const branch = await makeBranch('errors');
    const accountant = await makeUser('errors', 'CONTADOR', [branch.id]);
    const auth = tokenFor(accountant, branch.id);

    const invalid = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', auth)
      .send({ entryDate: '2098-13-01', branchId: branch.id, description: 'x', lines: [] });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('VALIDATION_ERROR');

    const unbalanced = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', auth)
      .send({
        ...validBody(branch.id, 'unbalanced'),
        lines: [
          { accountCode: '1101.01', debitBase: '50.06' },
          { accountCode: '4101.02', creditBase: '50.00' },
        ],
      });
    expect(unbalanced.status).toBe(422);
    expect(unbalanced.body.error).toBe('UNBALANCED_ENTRY');

    const missing = await request(app).get('/api/v1/journal-entries/nope').set('Authorization', auth);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('JOURNAL_ENTRY_NOT_FOUND');
  });

  it('reverses an entry once and rejects a second reversal', async () => {
    const branch = await makeBranch('reverse');
    const accountant = await makeUser('reverse', 'CONTADOR', [branch.id]);
    const auth = tokenFor(accountant, branch.id);

    const createdResponse = await request(app)
      .post('/api/v1/journal-entries')
      .set('Authorization', auth)
      .send(validBody(branch.id, 'reverse'));
    const id = createdResponse.body.journalEntry.id;

    const reverse = await request(app)
      .post(`/api/v1/journal-entries/${id}/reverse`)
      .set('Authorization', auth)
      .send({ entryDate: '2098-02-01' });
    expect(reverse.status).toBe(200);
    expect(reverse.body.original.status).toBe('REVERSED');
    expect(reverse.body.original.reversedByEntryId).toBe(reverse.body.reversal.id);
    expect(reverse.body.reversal.periodCode).toBe('2098-02');

    const again = await request(app)
      .post(`/api/v1/journal-entries/${id}/reverse`)
      .set('Authorization', auth)
      .send({ entryDate: '2098-02-01' });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('JOURNAL_ENTRY_ALREADY_REVERSED');
  });
});
