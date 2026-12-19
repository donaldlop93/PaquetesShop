import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'payable-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  supplierIds: [] as string[],
  expenseIds: [] as string[],
  payableIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `PAY_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal CxP ${tag}`,
      address: 'Direccion prueba',
      phone: '22223333',
      latitude: '13.100000',
      longitude: '-86.000000',
      isMain: false,
      active: true,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(role: UserRole, branchIds: string[]) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `pay_${tag}`,
      email: `pay_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario CxP ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeSupplier(currency: 'USD' | 'NIO' = 'NIO') {
  const tag = suffix();
  const supplier = await prisma.supplier.create({
    data: {
      code: `SUP_${tag}`.toUpperCase().slice(0, 20),
      name: `Proveedor CxP ${tag}`,
      currency,
    },
  });
  created.supplierIds.push(supplier.id);
  return supplier;
}

async function createCxpExpense(
  auth: string,
  input: {
    branchId: string;
    supplierId: string;
    invoiceNumber: string;
    amountOriginal?: string;
    currency?: 'NIO' | 'USD';
    installments?: Array<{ dueDate: string; amountOriginal: string }>;
  },
) {
  const amountOriginal = input.amountOriginal ?? '100.00';
  const currency = input.currency ?? 'NIO';
  const response = await request(app)
    .post('/api/v1/expenses')
    .set('Authorization', auth)
    .send({
      branchId: input.branchId,
      expenseDate: '2026-12-10',
      category: 'Mercadería',
      expenseAcctCode: '5201.01',
      paymentAcctCode: '2101.01',
      description: `Compra CxP ${input.invoiceNumber}`,
      currency,
      amountOriginal,
      payable: {
        supplierId: input.supplierId,
        invoiceNumber: input.invoiceNumber,
        installments: input.installments ?? [
          { dueDate: '2027-01-10', amountOriginal: '60.00' },
          { dueDate: '2027-02-10', amountOriginal: '40.00' },
        ],
      },
    });
  expect(response.status).toBe(201);
  created.expenseIds.push(response.body.expense.id as string);
  const payableId = response.body.expense.payableId as string;
  created.payableIds.push(payableId);
  return { expense: response.body.expense, payableId };
}

async function cleanup() {
  const entries = created.expenseIds.length
    ? await prisma.journalEntry.findMany({
        where: { sourceId: { in: created.expenseIds } },
        select: { id: true },
      })
    : [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    const payableIds = new Set(created.payableIds);
    if (created.supplierIds.length) {
      const bySupplier = await tx.payable.findMany({
        where: { supplierId: { in: created.supplierIds } },
        select: { id: true },
      });
      for (const row of bySupplier) payableIds.add(row.id);
    }
    if (payableIds.size) {
      const ids = [...payableIds];
      const payments = await tx.payablePayment.findMany({
        where: { payableId: { in: ids } },
        select: { id: true },
      });
      if (payments.length) {
        await tx.payablePaymentAllocation.deleteMany({
          where: { paymentId: { in: payments.map((p) => p.id) } },
        });
      }
      await tx.payablePaymentAllocation.deleteMany({
        where: { installment: { payableId: { in: ids } } },
      });
      await tx.payablePayment.deleteMany({ where: { payableId: { in: ids } } });
      await tx.payableInstallment.deleteMany({ where: { payableId: { in: ids } } });
      await tx.businessExpense.deleteMany({ where: { payableId: { in: ids } } });
      await tx.payable.deleteMany({ where: { id: { in: ids } } });
    }
    if (entries.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((e) => e.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
    }
    if (created.expenseIds.length) {
      await tx.businessExpense.deleteMany({ where: { id: { in: created.expenseIds } } });
    }
    if (created.supplierIds.length) {
      await tx.supplier.deleteMany({ where: { id: { in: created.supplierIds } } });
    }
    if (created.userIds.length) {
      await tx.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
      await tx.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
      await tx.user.deleteMany({ where: { id: { in: created.userIds } } });
    }
    if (created.branchIds.length) await tx.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  });
  created.userIds = [];
  created.branchIds = [];
  created.supplierIds = [];
  created.expenseIds = [];
  created.payableIds = [];
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('payable routes', () => {
  it('lista payables abiertos con cuotas y saldos', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador, branch.id);
    const supplier = await makeSupplier('NIO');
    await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-100',
    });

    const open = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=OPEN`)
      .set('Authorization', auth);
    expect(open.status).toBe(200);
    expect(open.body.payables).toHaveLength(1);
    const item = open.body.payables[0];
    expect(item.supplierId).toBe(supplier.id);
    expect(item.supplierName).toBe(supplier.name);
    expect(item.branchId).toBe(branch.id);
    expect(item.invoiceNumber).toBe('FAC-100');
    expect(item.currency).toBe('NIO');
    expect(item.exchangeRate).toBe('1.0000');
    expect(item.totalOriginal).toBe('100.00');
    expect(item.totalBaseNio).toBe('100.00');
    expect(item.paidBaseNio).toBe('0.00');
    expect(item.balanceBaseNio).toBe('100.00');
    expect(item.status).toBe('OPEN');
    expect(item.dueDate).toBe('2027-01-10');
    expect(item.nextDueDate).toBe('2027-01-10');
    expect(typeof item.journalEntryId).toBe('string');
    expect(typeof item.createdAt).toBe('string');
    expect(item.installments).toHaveLength(2);
    expect(item.installments[0]).toMatchObject({
      installmentNumber: 1,
      dueDate: '2027-01-10',
      amountOriginal: '60.00',
      amountBaseNio: '60.00',
      paidOriginal: '0.00',
      paidBaseNio: '0.00',
      balanceBaseNio: '60.00',
    });
    expect(item.installments[1]).toMatchObject({
      installmentNumber: 2,
      dueDate: '2027-02-10',
      amountOriginal: '40.00',
      amountBaseNio: '40.00',
      balanceBaseNio: '40.00',
    });
    expect(open.body.pagination).toMatchObject({ page: 1, limit: 20, total: 1, pages: 1 });

    const defaultStatus = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(defaultStatus.status).toBe(200);
    expect(defaultStatus.body.payables).toHaveLength(1);

    const paid = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=PAID`)
      .set('Authorization', auth);
    expect(paid.status).toBe(200);
    expect(paid.body.payables).toEqual([]);
    expect(paid.body.pagination.total).toBe(0);
  });

  it('filtra por sucursal y proveedor y devuelve detalle', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const admin = await makeUser('ADMIN', [branchA.id, branchB.id]);
    const contadorB = await makeUser('CONTADOR', [branchB.id]);
    const adminAuth = tokenFor(admin, branchA.id);
    const contadorBAuth = tokenFor(contadorB, branchB.id);
    const supplier1 = await makeSupplier('NIO');
    const supplier2 = await makeSupplier('NIO');
    const payableA = await createCxpExpense(adminAuth, {
      branchId: branchA.id,
      supplierId: supplier1.id,
      invoiceNumber: 'FAC-A',
    });
    const payableB = await createCxpExpense(adminAuth, {
      branchId: branchB.id,
      supplierId: supplier2.id,
      invoiceNumber: 'FAC-B',
    });

    const forbidden = await request(app)
      .get(`/api/v1/payables?branchId=${branchA.id}`)
      .set('Authorization', contadorBAuth);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('BRANCH_FORBIDDEN');

    const ownBranch = await request(app)
      .get('/api/v1/payables')
      .set('Authorization', contadorBAuth);
    expect(ownBranch.status).toBe(200);
    expect(ownBranch.body.payables.map((item: { id: string }) => item.id)).toEqual([payableB.payableId]);

    const all = await request(app).get('/api/v1/payables').set('Authorization', adminAuth);
    expect(all.status).toBe(200);
    const allIds = all.body.payables.map((item: { id: string }) => item.id);
    expect(allIds).toContain(payableA.payableId);
    expect(allIds).toContain(payableB.payableId);

    const bySupplier = await request(app)
      .get(`/api/v1/payables?supplierId=${supplier1.id}`)
      .set('Authorization', adminAuth);
    expect(bySupplier.status).toBe(200);
    expect(bySupplier.body.payables).toHaveLength(1);
    expect(bySupplier.body.payables[0].id).toBe(payableA.payableId);

    const detail = await request(app)
      .get(`/api/v1/payables/${payableA.payableId}`)
      .set('Authorization', adminAuth);
    expect(detail.status).toBe(200);
    expect(detail.body.payable.id).toBe(payableA.payableId);
    expect(detail.body.payable.invoiceNumber).toBe('FAC-A');
    expect(detail.body.payable.installments).toHaveLength(2);
    expect(detail.body.payments).toEqual([]);

    const detailForbidden = await request(app)
      .get(`/api/v1/payables/${payableA.payableId}`)
      .set('Authorization', contadorBAuth);
    expect(detailForbidden.status).toBe(403);
    expect(detailForbidden.body.error).toBe('BRANCH_FORBIDDEN');

    const missing = await request(app)
      .get('/api/v1/payables/payable-does-not-exist')
      .set('Authorization', adminAuth);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('PAYABLE_NOT_FOUND');
  });

  it('muestra estado parcial, proximo vencimiento y pagos serializados en detalle', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador, branch.id);
    const supplier = await makeSupplier('NIO');
    const { payableId } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-PART',
    });
    const payable = await prisma.payable.findUniqueOrThrow({
      where: { id: payableId },
      include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    });
    const first = payable.installments[0];
    const second = payable.installments[1];
    await prisma.$transaction([
      prisma.payable.update({ where: { id: payableId }, data: { paidBaseNio: '70.00' } }),
      prisma.payableInstallment.update({
        where: { id: first.id },
        data: { paidOriginal: '60.00', paidBaseNio: '60.00' },
      }),
      prisma.payableInstallment.update({
        where: { id: second.id },
        data: { paidOriginal: '10.00', paidBaseNio: '10.00' },
      }),
      prisma.payablePayment.create({
        data: {
          payableId,
          branchId: branch.id,
          idempotencyKey: `pay-${suffix()}`,
          paymentDate: new Date('2026-12-15T00:00:00.000Z'),
          paymentAcctCode: '1102.01',
          currency: 'NIO',
          exchangeRate: '1.0000',
          amountOriginal: '70.00',
          amountBaseNio: '70.00',
          principalBaseNio: '70.00',
          fxGainBaseNio: '0.00',
          fxLossBaseNio: '0.00',
          reference: 'TRF-001',
          createdById: contador.id,
          allocations: {
            create: [
              { installmentId: first.id, amountOriginal: '60.00', amountBaseNio: '60.00' },
              { installmentId: second.id, amountOriginal: '10.00', amountBaseNio: '10.00' },
            ],
          },
        },
      }),
    ]);

    const list = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=OPEN`)
      .set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.payables).toHaveLength(1);
    expect(list.body.payables[0].status).toBe('PARTIAL');
    expect(list.body.payables[0].balanceBaseNio).toBe('30.00');
    expect(list.body.payables[0].nextDueDate).toBe('2027-02-10');
    expect(list.body.payables[0].installments[0].balanceBaseNio).toBe('0.00');
    expect(list.body.payables[0].installments[1].balanceBaseNio).toBe('30.00');

    const detail = await request(app)
      .get(`/api/v1/payables/${payableId}`)
      .set('Authorization', auth);
    expect(detail.status).toBe(200);
    expect(detail.body.payable.status).toBe('PARTIAL');
    expect(detail.body.payable.balanceBaseNio).toBe('30.00');
    expect(detail.body.payments).toHaveLength(1);
    const payment = detail.body.payments[0];
    expect(payment).toMatchObject({
      payableId,
      branchId: branch.id,
      cashSessionId: null,
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.01',
      currency: 'NIO',
      exchangeRate: '1.0000',
      amountOriginal: '70.00',
      amountBaseNio: '70.00',
      principalBaseNio: '70.00',
      fxGainBaseNio: '0.00',
      fxLossBaseNio: '0.00',
      reference: 'TRF-001',
      journalEntryId: null,
      createdById: contador.id,
    });
    expect(typeof payment.id).toBe('string');
    expect(typeof payment.idempotencyKey).toBe('string');
    expect(typeof payment.createdAt).toBe('string');
    expect(payment.allocations).toHaveLength(2);
    expect(payment.allocations[0]).toMatchObject({
      installmentId: first.id,
      installmentNumber: 1,
      amountOriginal: '60.00',
      amountBaseNio: '60.00',
    });
    expect(payment.allocations[1]).toMatchObject({
      installmentId: second.id,
      installmentNumber: 2,
      amountOriginal: '10.00',
      amountBaseNio: '10.00',
    });
  });
});
