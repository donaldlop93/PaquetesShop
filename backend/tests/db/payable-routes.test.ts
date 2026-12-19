import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { roundHalfUp, toDecimal } from '../../src/utils/decimal';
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
  sessionIds: [] as string[],
  exchangeRateIds: [] as string[],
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

async function ensureExchangeRate(date: string, officialRate: string) {
  const rateDate = new Date(`${date}T00:00:00.000Z`);
  const existing = await prisma.exchangeRate.findUnique({ where: { rateDate } });
  if (existing) return existing.officialRate.toFixed(4);
  const row = await prisma.exchangeRate.create({
    data: {
      rateDate,
      officialRate,
      buyRate: officialRate,
      sellRate: officialRate,
      source: 'TEST',
      createdById: 'test-fixture',
    },
  });
  created.exchangeRateIds.push(row.id);
  return row.officialRate.toFixed(4);
}

async function openSession(auth: string, branchId: string, nio = '100.00', usd = '0.00') {
  const response = await request(app)
    .post('/api/v1/cash-sessions/open')
    .set('Authorization', auth)
    .send({ branchId, openingCashNio: nio, openingCashUsd: usd });
  expect(response.status).toBe(201);
  created.sessionIds.push(response.body.session.id);
  return response.body.session as { id: string };
}

async function createCxpExpense(
  auth: string,
  input: {
    branchId: string;
    supplierId: string;
    invoiceNumber: string;
    amountOriginal?: string;
    currency?: 'NIO' | 'USD';
    expenseDate?: string;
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
      expenseDate: input.expenseDate ?? '2026-12-10',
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
  const payableIds = new Set(created.payableIds);
  if (created.supplierIds.length) {
    const bySupplier = await prisma.payable.findMany({
      where: { supplierId: { in: created.supplierIds } },
      select: { id: true },
    });
    for (const row of bySupplier) payableIds.add(row.id);
  }
  const payableIdList = [...payableIds];
  const payments = payableIdList.length
    ? await prisma.payablePayment.findMany({
        where: { payableId: { in: payableIdList } },
        select: { id: true },
      })
    : [];
  const paymentIds = payments.map((p) => p.id);
  const sourceIds = [...created.expenseIds, ...paymentIds, ...created.sessionIds];
  const entries = sourceIds.length
    ? await prisma.journalEntry.findMany({
        where: { sourceId: { in: sourceIds } },
        select: { id: true },
      })
    : [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (payableIdList.length) {
      if (paymentIds.length) {
        await tx.payablePaymentAllocation.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
      }
      await tx.payablePaymentAllocation.deleteMany({
        where: { installment: { payableId: { in: payableIdList } } },
      });
      await tx.payablePayment.deleteMany({ where: { payableId: { in: payableIdList } } });
      await tx.payableInstallment.deleteMany({ where: { payableId: { in: payableIdList } } });
      await tx.businessExpense.deleteMany({ where: { payableId: { in: payableIdList } } });
      await tx.payable.deleteMany({ where: { id: { in: payableIdList } } });
    }
    if (entries.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((e) => e.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
    }
    if (created.expenseIds.length) {
      await tx.businessExpense.deleteMany({ where: { id: { in: created.expenseIds } } });
    }
    if (created.sessionIds.length) {
      await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashRegisterSession.deleteMany({ where: { id: { in: created.sessionIds } } });
    }
    if (created.supplierIds.length) {
      await tx.supplier.deleteMany({ where: { id: { in: created.supplierIds } } });
    }
    if (created.exchangeRateIds.length) {
      await tx.exchangeRate.deleteMany({ where: { id: { in: created.exchangeRateIds } } });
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
  created.sessionIds = [];
  created.exchangeRateIds = [];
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

  it('paga CxP NIO en cuotas FIFO y permite pago parcial', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador, branch.id);
    const supplier = await makeSupplier('NIO');
    const { payableId } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-FIFO',
    });

    const pay70 = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-15',
        paymentAcctCode: '1102.01',
        cashSessionId: null,
        amountOriginal: '70.00',
      });
    expect(pay70.status).toBe(201);
    expect(pay70.body.replayed).toBe(false);
    const payment = pay70.body.payment;
    expect(payment).toMatchObject({
      payableId,
      branchId: branch.id,
      cashSessionId: null,
      paymentAcctCode: '1102.01',
      currency: 'NIO',
      exchangeRate: '1.0000',
      amountOriginal: '70.00',
      amountBaseNio: '70.00',
      principalBaseNio: '70.00',
      fxGainBaseNio: '0.00',
      fxLossBaseNio: '0.00',
    });
    expect(payment.allocations).toHaveLength(2);
    expect(payment.allocations[0]).toMatchObject({
      installmentNumber: 1,
      amountOriginal: '60.00',
      amountBaseNio: '60.00',
    });
    expect(payment.allocations[1]).toMatchObject({
      installmentNumber: 2,
      amountOriginal: '10.00',
      amountBaseNio: '10.00',
    });

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: payment.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.sourceModule).toBe('PAYABLE_PAYMENT');
    expect(entry.lines.find((l) => l.account.code === '2101.01')?.debitBase.toFixed(2)).toBe('70.00');
    expect(entry.lines.find((l) => l.account.code === '1102.01')?.creditBase.toFixed(2)).toBe('70.00');
    const totalDebit = entry.lines.reduce((s, l) => s.plus(l.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry.lines.reduce((s, l) => s.plus(l.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));

    const list = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=OPEN`)
      .set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.payables[0].status).toBe('PARTIAL');
    expect(list.body.payables[0].balanceBaseNio).toBe('30.00');
    expect(list.body.payables[0].installments[0].balanceBaseNio).toBe('0.00');
    expect(list.body.payables[0].installments[1].balanceBaseNio).toBe('30.00');

    const pay30 = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-16',
        paymentAcctCode: '1102.01',
        cashSessionId: null,
        amountOriginal: '30.00',
      });
    expect(pay30.status).toBe(201);

    const open = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=OPEN`)
      .set('Authorization', auth);
    expect(open.body.payables).toHaveLength(0);
    const all = await request(app)
      .get(`/api/v1/payables?branchId=${branch.id}&status=ALL`)
      .set('Authorization', auth);
    expect(all.body.payables[0].status).toBe('PAID');
    expect(all.body.payables[0].balanceBaseNio).toBe('0.00');
  });

  it('paga USD CxP con diferencia cambiaria ganancia o perdida', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador, branch.id);
    const supplier = await makeSupplier('USD');
    await ensureExchangeRate('2026-11-15', '36.0000');
    await ensureExchangeRate('2026-11-20', '37.0000');
    await ensureExchangeRate('2026-11-22', '35.0000');

    const { payableId } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-FX1',
      currency: 'USD',
      expenseDate: '2026-11-15',
      amountOriginal: '100.00',
      installments: [{ dueDate: '2027-01-10', amountOriginal: '100.00' }],
    });

    const pay = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-11-20',
        paymentAcctCode: '1102.02',
        cashSessionId: null,
        amountOriginal: '100.00',
      });
    expect(pay.status).toBe(201);
    expect(pay.body.payment).toMatchObject({
      currency: 'USD',
      exchangeRate: '37.0000',
      amountOriginal: '100.00',
      amountBaseNio: '3700.00',
      principalBaseNio: '3600.00',
      fxGainBaseNio: '0.00',
      fxLossBaseNio: '100.00',
    });
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: pay.body.payment.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.lines.find((l) => l.account.code === '2101.01')?.debitBase.toFixed(2)).toBe('3600.00');
    expect(entry.lines.find((l) => l.account.code === '5301.01')?.debitBase.toFixed(2)).toBe('100.00');
    expect(entry.lines.find((l) => l.account.code === '1102.02')?.creditBase.toFixed(2)).toBe('3700.00');

    const { payableId: payableId2 } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-FX2',
      currency: 'USD',
      expenseDate: '2026-11-15',
      amountOriginal: '100.00',
      installments: [{ dueDate: '2027-01-10', amountOriginal: '100.00' }],
    });
    const pay2 = await request(app)
      .post(`/api/v1/payables/${payableId2}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-11-22',
        paymentAcctCode: '1102.02',
        cashSessionId: null,
        amountOriginal: '100.00',
      });
    expect(pay2.status).toBe(201);
    expect(pay2.body.payment).toMatchObject({
      currency: 'USD',
      exchangeRate: '35.0000',
      amountOriginal: '100.00',
      amountBaseNio: '3500.00',
      principalBaseNio: '3600.00',
      fxGainBaseNio: '100.00',
      fxLossBaseNio: '0.00',
    });
    const entry2 = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: pay2.body.payment.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry2.lines.find((l) => l.account.code === '2101.01')?.debitBase.toFixed(2)).toBe('3600.00');
    expect(entry2.lines.find((l) => l.account.code === '4201.01')?.creditBase.toFixed(2)).toBe('100.00');
    expect(entry2.lines.find((l) => l.account.code === '1102.02')?.creditBase.toFixed(2)).toBe('3500.00');
  });

  it('reintenta idempotentemente y rechaza conflicto o sobrepago', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador, branch.id);
    const supplier = await makeSupplier('USD');
    await ensureExchangeRate('2026-12-10', '36.5000');
    const { payableId } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-IDEM',
      currency: 'USD',
      amountOriginal: '100.00',
      installments: [
        { dueDate: '2027-01-10', amountOriginal: '33.33' },
        { dueDate: '2027-02-10', amountOriginal: '33.33' },
        { dueDate: '2027-03-10', amountOriginal: '33.34' },
      ],
    });

    const key = crypto.randomUUID();
    const payload = {
      idempotencyKey: key,
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.02',
      cashSessionId: null,
      amountOriginal: '33.33',
    };

    const first = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.replayed).toBe(false);
    const firstId = first.body.payment.id;

    const replay = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.payment.id).toBe(firstId);
    expect(await prisma.payablePayment.count({ where: { payableId } })).toBe(1);

    const conflict = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({ ...payload, amountOriginal: '40.00' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('IDEMPOTENCY_CONFLICT');

    const overpay = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-16',
        paymentAcctCode: '1102.02',
        cashSessionId: null,
        amountOriginal: '70.00',
      });
    expect(overpay.status).toBe(422);
    expect(overpay.body.error).toBe('PAYMENT_EXCEEDS_BALANCE');

    const final = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-16',
        paymentAcctCode: '1102.02',
        cashSessionId: null,
        amountOriginal: '66.67',
      });
    expect(final.status).toBe(201);
    const payable = await prisma.payable.findUniqueOrThrow({ where: { id: payableId } });
    expect(payable.paidBaseNio.toFixed(2)).toBe(payable.totalBaseNio.toFixed(2));
  });

  it('valida caja, sucursal, rol y cuenta en pago CxP', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const admin = await makeUser('ADMIN', [branchA.id, branchB.id]);
    const contadorA = await makeUser('CONTADOR', [branchA.id]);
    const contadorB = await makeUser('CONTADOR', [branchB.id]);
    const cashierA = await makeUser('CAJERO', [branchA.id]);
    const cashierB = await makeUser('CAJERO', [branchB.id]);
    const supplier = await makeSupplier('NIO');
    const adminAuth = tokenFor(admin, branchA.id);
    const cashierAAuth = tokenFor(cashierA, branchA.id);
    const { payableId } = await createCxpExpense(adminAuth, {
      branchId: branchA.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-VAL',
    });

    const pay = (auth: string, body: Record<string, unknown>) =>
      request(app).post(`/api/v1/payables/${payableId}/payments`).set('Authorization', auth).send(body);

    const noSession = await pay(adminAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1101.01',
      cashSessionId: null,
      amountOriginal: '10.00',
    });
    expect(noSession.status).toBe(422);
    expect(noSession.body.error).toBe('CASH_SESSION_REQUIRED');

    const sessionA = await openSession(cashierAAuth, branchA.id, '100.00', '0.00');

    const forbiddenAcct = await pay(cashierAAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
      amountOriginal: '10.00',
    });
    expect(forbiddenAcct.status).toBe(403);
    expect(forbiddenAcct.body.error).toBe('FORBIDDEN_ACCOUNT');

    const cashOk = await pay(cashierAAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1101.01',
      cashSessionId: sessionA.id,
      amountOriginal: '10.00',
    });
    expect(cashOk.status).toBe(201);

    const foreignOwner = await pay(tokenFor(contadorA, branchA.id), {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1101.01',
      cashSessionId: sessionA.id,
      amountOriginal: '10.00',
    });
    expect(foreignOwner.status).toBe(403);
    expect(foreignOwner.body.error).toBe('CASH_SESSION_FORBIDDEN');

    const closeSession = await request(app)
      .post(`/api/v1/cash-sessions/${sessionA.id}/close`)
      .set('Authorization', cashierAAuth)
      .send({ countedCashNio: '90.00', countedCashUsd: '0.00' });
    expect(closeSession.status).toBe(200);
    const afterClose = await pay(cashierAAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1101.01',
      cashSessionId: sessionA.id,
      amountOriginal: '10.00',
    });
    expect(afterClose.status).toBe(409);
    expect(afterClose.body.error).toBe('CASH_SESSION_CLOSED');

    const sessionB = await openSession(tokenFor(cashierB, branchB.id), branchB.id, '100.00', '0.00');
    const branchMismatch = await pay(adminAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1101.01',
      cashSessionId: sessionB.id,
      amountOriginal: '10.00',
    });
    expect(branchMismatch.status).toBe(422);
    expect(branchMismatch.body.error).toBe('CASH_SESSION_BRANCH_MISMATCH');

    const contadorBAuth = tokenFor(contadorB, branchB.id);
    const foreignBranch = await pay(contadorBAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
      amountOriginal: '10.00',
    });
    expect(foreignBranch.status).toBe(403);
    expect(foreignBranch.body.error).toBe('BRANCH_FORBIDDEN');

    const currencyMismatch = await pay(adminAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.02',
      cashSessionId: null,
      amountOriginal: '10.00',
    });
    expect(currencyMismatch.status).toBe(422);
    expect(currencyMismatch.body.error).toBe('PAYMENT_CURRENCY_MISMATCH');

    const notApplicable = await pay(adminAuth, {
      idempotencyKey: crypto.randomUUID(),
      paymentDate: '2026-12-15',
      paymentAcctCode: '1102.01',
      cashSessionId: sessionA.id,
      amountOriginal: '10.00',
    });
    expect(notApplicable.status).toBe(422);
    expect(notApplicable.body.error).toBe('CASH_SESSION_NOT_APPLICABLE');
  });

  it('descuenta pago CxP en efectivo del efectivo esperado y cierre de caja', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const auth = tokenFor(cashier, branch.id);
    const supplier = await makeSupplier('NIO');
    const { payableId } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-CASH',
    });

    const session = await openSession(auth, branch.id, '100.00', '0.00');
    const pay = await request(app)
      .post(`/api/v1/payables/${payableId}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-15',
        paymentAcctCode: '1101.01',
        cashSessionId: session.id,
        amountOriginal: '40.00',
      });
    expect(pay.status).toBe(201);

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '60.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('60.00');
    expect(close.body.session.varianceNio).toBe('0.00');

    const supplierUsd = await makeSupplier('USD');
    await ensureExchangeRate('2026-12-10', '36.0000');
    const { payableId: payableUsd } = await createCxpExpense(auth, {
      branchId: branch.id,
      supplierId: supplierUsd.id,
      invoiceNumber: 'FAC-CASHUSD',
      currency: 'USD',
      amountOriginal: '100.00',
      installments: [{ dueDate: '2027-01-10', amountOriginal: '100.00' }],
    });
    const sessionUsd = await openSession(auth, branch.id, '0.00', '100.00');
    const payUsd = await request(app)
      .post(`/api/v1/payables/${payableUsd}/payments`)
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        paymentDate: '2026-12-15',
        paymentAcctCode: '1101.02',
        cashSessionId: sessionUsd.id,
        amountOriginal: '20.00',
      });
    expect(payUsd.status).toBe(201);

    const closeUsd = await request(app)
      .post(`/api/v1/cash-sessions/${sessionUsd.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '0.00', countedCashUsd: '80.00' });
    expect(closeUsd.status).toBe(200);
    expect(closeUsd.body.session.expectedCashUsd).toBe('80.00');
    expect(closeUsd.body.session.varianceUsd).toBe('0.00');
  });
});
