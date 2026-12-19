import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool, pool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'reports-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
  customerIds: [] as string[],
  supplierIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeBranch() {
  const branch = await prisma.branch.create({
    data: {
      code: `RP${suffix()}`.slice(0, 12).toUpperCase(),
      name: `Sucursal reportes ${suffix()}`,
      address: 'Direccion prueba',
      phone: '555-0401',
      latitude: 13.0911,
      longitude: -86.0022,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(role: UserRole, branchIds: string[]) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `rp_${tag}`,
      email: `rp_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario reportes ${tag}`,
      role,
    },
  });
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function createEntry(auth: string, branchId: string, entryDate: string, lines: Array<Record<string, string>>) {
  const response = await request(app)
    .post('/api/v1/journal-entries')
    .set('Authorization', auth)
    .send({ entryDate, branchId, description: 'Asiento de prueba reportes', lines });
  expect(response.status).toBe(201);
}

async function cleanup() {
  if (created.branchIds.length) {
    const entries = await prisma.journalEntry.findMany({ where: { branchId: { in: created.branchIds } }, select: { id: true } });
    const entryIds = entries.map((entry) => entry.id);
    await prisma.customerLedgerEntry.deleteMany({ where: { branchId: { in: created.branchIds } } });
    await prisma.payableInstallment.deleteMany({ where: { payable: { branchId: { in: created.branchIds } } } });
    await prisma.payable.deleteMany({ where: { branchId: { in: created.branchIds } } });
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
         WHERE p."periodCode" = '2096-02'
           AND NOT EXISTS (SELECT 1 FROM "JournalEntry" e WHERE e."periodCode" = p."periodCode")`,
      );
      await client.query("SET session_replication_role = 'origin'");
    } finally {
      client.release();
    }
  }
  if (created.customerIds.length) {
    await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  }
  if (created.supplierIds.length) {
    await prisma.supplier.deleteMany({ where: { id: { in: created.supplierIds } } });
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.branchIds } } });
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  }
  created.branchIds = [];
  created.userIds = [];
  created.customerIds = [];
  created.supplierIds = [];
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('management reports routes', () => {
  it('enforces auth and report roles', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const contador = await makeUser('CONTADOR', [branch.id]);
    const noAuth = await request(app).get('/api/v1/reports/trial-balance');
    expect(noAuth.status).toBe(401);
    const forbidden = await request(app)
      .get(`/api/v1/reports/trial-balance?branchId=${branch.id}`)
      .set('Authorization', tokenFor(cashier, branch.id));
    expect(forbidden.status).toBe(403);
    const allowed = await request(app)
      .get(`/api/v1/reports/trial-balance?branchId=${branch.id}`)
      .set('Authorization', tokenFor(contador, branch.id));
    expect(allowed.status).toBe(200);
  });

  it('builds trial balance, income statement and balance sheet from posted entries', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    await createEntry(auth, branch.id, '2096-02-10', [
      { accountCode: '1101.01', debitBase: '100.00' },
      { accountCode: '4101.02', creditBase: '100.00' },
    ]);
    await createEntry(auth, branch.id, '2096-02-11', [
      { accountCode: '5201.05', debitBase: '30.00' },
      { accountCode: '1101.01', creditBase: '30.00' },
    ]);

    const trial = await request(app)
      .get(`/api/v1/reports/trial-balance?branchId=${branch.id}&from=2096-02-01&to=2096-02-28`)
      .set('Authorization', auth);
    expect(trial.status).toBe(200);
    expect(trial.body.report.totals).toEqual({ debit: '130.00', credit: '130.00' });
    expect(trial.body.report.rows.find((row: { code: string }) => row.code === '1101.01')).toMatchObject({
      debit: '100.00',
      credit: '30.00',
      balance: '70.00',
    });

    const income = await request(app)
      .get(`/api/v1/reports/income-statement?branchId=${branch.id}&from=2096-02-01&to=2096-02-28`)
      .set('Authorization', auth);
    expect(income.status).toBe(200);
    expect(income.body.report.totals).toMatchObject({ revenueNio: '100.00', expenseNio: '30.00', netNio: '70.00', marginPct: '70.00' });

    const balance = await request(app)
      .get(`/api/v1/reports/balance-sheet?branchId=${branch.id}&asOf=2096-02-28`)
      .set('Authorization', auth);
    expect(balance.status).toBe(200);
    expect(balance.body.report.totals).toMatchObject({
      assetsNio: '70.00',
      liabilitiesNio: '0.00',
      equityNio: '0.00',
      resultNio: '70.00',
      liabilitiesAndEquityNio: '70.00',
      balanced: true,
    });
  });

  it('ages customer receivables and supplier payables by due date buckets', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    const tag = suffix();
    const uniquePhone = `5058${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
    const customer = await prisma.customer.create({
      data: { code: `CLI-${tag}`.slice(0, 20), fullName: 'Cliente reportes', phone: uniquePhone },
    });
    created.customerIds.push(customer.id);
    const supplier = await prisma.supplier.create({ data: { code: `SUP-${tag}`.slice(0, 20), name: 'Proveedor reportes' } });
    created.supplierIds.push(supplier.id);
    await prisma.customerLedgerEntry.createMany({
      data: [
        {
          customerId: customer.id,
          branchId: branch.id,
          entryType: 'CREDIT_SALE',
          description: 'Corriente',
          dueDate: new Date('2096-03-10'),
          amountBaseNio: '50.00',
          balanceNio: '50.00',
        },
        {
          customerId: customer.id,
          branchId: branch.id,
          entryType: 'CREDIT_SALE',
          description: 'Vencida 45 días',
          dueDate: new Date('2096-01-24'),
          amountBaseNio: '40.00',
          balanceNio: '40.00',
        },
        {
          customerId: customer.id,
          branchId: branch.id,
          entryType: 'CREDIT_SALE',
          description: 'Pagada',
          dueDate: new Date('2096-01-01'),
          amountBaseNio: '10.00',
          paidBaseNio: '10.00',
          balanceNio: '0.00',
          status: 'PAID',
        },
      ],
    });
    await prisma.payable.createMany({
      data: [
        {
          supplierId: supplier.id,
          branchId: branch.id,
          invoiceNumber: 'F-001',
          currency: 'NIO',
          exchangeRate: '1.0000',
          totalOriginal: '80.00',
          totalBaseNio: '80.00',
          paidBaseNio: '30.00',
          dueDate: new Date('2096-03-05'),
        },
        {
          supplierId: supplier.id,
          branchId: branch.id,
          invoiceNumber: 'F-002',
          currency: 'NIO',
          exchangeRate: '1.0000',
          totalOriginal: '35.00',
          totalBaseNio: '35.00',
          paidBaseNio: '35.00',
          dueDate: new Date('2095-12-01'),
        },
      ],
    });
    const ar = await request(app)
      .get(`/api/v1/reports/ar-aging?branchId=${branch.id}&asOf=2096-03-10`)
      .set('Authorization', auth);
    expect(ar.status).toBe(200);
    expect(ar.body.report.rows).toHaveLength(2);
    expect(ar.body.report.totals).toMatchObject({ CURRENT: '50.00', DAYS_31_60: '40.00', total: '90.00' });

    const ap = await request(app)
      .get(`/api/v1/reports/ap-aging?branchId=${branch.id}&asOf=2096-03-10`)
      .set('Authorization', auth);
    expect(ap.status).toBe(200);
    expect(ap.body.report.rows).toHaveLength(1);
    expect(ap.body.report.totals).toMatchObject({ DAYS_1_30: '50.00', total: '50.00' });
  });

  it('agrupa cuotas CxP por vencimiento y excluye cuotas pagadas', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    const tag = suffix();
    const supplier = await prisma.supplier.create({ data: { code: `SUP-${tag}`.slice(0, 20), name: 'Proveedor cuotas' } });
    created.supplierIds.push(supplier.id);
    const payable = await prisma.payable.create({
      data: {
        supplierId: supplier.id,
        branchId: branch.id,
        invoiceNumber: 'F-CUOTAS-001',
        currency: 'NIO',
        exchangeRate: '1.0000',
        totalOriginal: '100.00',
        totalBaseNio: '100.00',
        paidBaseNio: '60.00',
        dueDate: new Date('2096-01-24'),
        installments: {
          create: [
            {
              installmentNumber: 1,
              dueDate: new Date('2096-03-05'),
              amountOriginal: '50.00',
              amountBaseNio: '50.00',
              paidOriginal: '50.00',
              paidBaseNio: '50.00',
            },
            {
              installmentNumber: 2,
              dueDate: new Date('2096-03-15'),
              amountOriginal: '30.00',
              amountBaseNio: '30.00',
              paidOriginal: '0.00',
              paidBaseNio: '0.00',
            },
            {
              installmentNumber: 3,
              dueDate: new Date('2096-01-24'),
              amountOriginal: '20.00',
              amountBaseNio: '20.00',
              paidOriginal: '10.00',
              paidBaseNio: '10.00',
            },
          ],
        },
      },
      include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    });
    const ap = await request(app)
      .get(`/api/v1/reports/ap-aging?branchId=${branch.id}&asOf=2096-03-10`)
      .set('Authorization', auth);
    expect(ap.status).toBe(200);
    expect(ap.body.report.rows).toHaveLength(2);
    const [cuota3, cuota2] = ap.body.report.rows;
    expect(cuota2).toMatchObject({
      id: payable.installments[1].id,
      payableId: payable.id,
      installmentNumber: 2,
      invoiceNumber: 'F-CUOTAS-001',
      supplierName: 'Proveedor cuotas',
      currency: 'NIO',
      bucket: 'CURRENT',
      balanceNio: '30.00',
    });
    expect(cuota3).toMatchObject({
      id: payable.installments[2].id,
      payableId: payable.id,
      installmentNumber: 3,
      bucket: 'DAYS_31_60',
      balanceNio: '10.00',
    });
    expect(ap.body.report.totals).toEqual({
      CURRENT: '30.00',
      DAYS_1_30: '0.00',
      DAYS_31_60: '10.00',
      DAYS_61_90: '0.00',
      DAYS_OVER_90: '0.00',
      total: '40.00',
    });
  });

  it('returns cashier and executive dashboards with role scope', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const cashier = await makeUser('CAJERO', [branch.id]);
    const adminAuth = tokenFor(admin, branch.id);
    const cashierAuth = tokenFor(cashier, branch.id);
    await createEntry(adminAuth, branch.id, '2096-02-10', [
      { accountCode: '1101.01', debitBase: '100.00' },
      { accountCode: '4101.02', creditBase: '100.00' },
    ]);
    const cashierDashboard = await request(app)
      .get(`/api/v1/dashboard/cashier?branchId=${branch.id}`)
      .set('Authorization', cashierAuth);
    expect(cashierDashboard.status).toBe(200);
    expect(cashierDashboard.body.report).toMatchObject({
      jinotega: { total: 0, air: 0, mar: 0, national: 0, over7Days: 0 },
      enTransito: 0,
      deliveredToday: 0,
      activeErrands: 0,
      openCashSession: { open: false, sessionId: null },
    });

    const forbiddenExecutive = await request(app)
      .get(`/api/v1/reports/dashboard/executive?branchId=${branch.id}&from=2096-02-01&to=2096-02-28`)
      .set('Authorization', cashierAuth);
    expect(forbiddenExecutive.status).toBe(403);
    const executive = await request(app)
      .get(`/api/v1/reports/dashboard/executive?branchId=${branch.id}&from=2096-02-01&to=2096-02-28`)
      .set('Authorization', adminAuth);
    expect(executive.status).toBe(200);
    expect(executive.body.report.kpis).toMatchObject({ revenueNio: '100.00', expensesNio: '0.00', netNio: '100.00', cashFlowNio: '100.00' });
  });
});
