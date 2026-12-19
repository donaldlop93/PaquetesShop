import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const SECRET = 'expense-routes-secret-0123456789-0123456789';
const uploadDir = mkdtempSync(join(tmpdir(), 'pj-expense-uploads-'));
const app = createApp({ prisma, jwtSecret: SECRET, uploadDir });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  sessionIds: [] as string[],
  expenseIds: [] as string[],
  employeeIds: [] as string[],
  supplierIds: [] as string[],
  payableIds: [] as string[],
  exchangeRateIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `EX_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal gasto ${tag}`,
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

async function makeUser(role: UserRole, branchIds: string[], withEmployee = false) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `exp_${tag}`,
      email: `exp_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario gasto ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  let employeeId: string | null = null;
  if (withEmployee) {
    const employee = await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        branchId: branchIds[0],
        nationalId: `EXID-${tag}`,
        hireDate: new Date('2026-01-01'),
        baseSalaryNio: '15000.00',
        isCourier: false,
      },
    });
    employeeId = employee.id;
    created.employeeIds.push(employee.id);
  }
  return { user, employeeId };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string, employeeId: string | null = null) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId }, SECRET, '1h')}`;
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

async function makeSupplier(currency: 'USD' | 'NIO' = 'USD') {
  const tag = suffix();
  const supplier = await prisma.supplier.create({
    data: {
      code: `SUP_${tag}`.toUpperCase().slice(0, 20),
      name: `Proveedor gasto ${tag}`,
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

async function cleanup() {
  const sourceIds = [...created.sessionIds, ...created.expenseIds];
  const entries = sourceIds.length
    ? await prisma.journalEntry.findMany({ where: { sourceId: { in: sourceIds } }, select: { id: true } })
    : [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (entries.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((e) => e.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
    }
    if (created.expenseIds.length) await tx.businessExpense.deleteMany({ where: { id: { in: created.expenseIds } } });
    if (created.supplierIds.length || created.payableIds.length) {
      const payables = await tx.payable.findMany({
        where: {
          OR: [
            ...(created.supplierIds.length ? [{ supplierId: { in: created.supplierIds } }] : []),
            ...(created.payableIds.length ? [{ id: { in: created.payableIds } }] : []),
          ],
        },
        select: { id: true },
      });
      const payableIds = payables.map((p) => p.id);
      if (payableIds.length) {
        const payments = await tx.payablePayment.findMany({
          where: { payableId: { in: payableIds } },
          select: { id: true },
        });
        if (payments.length) {
          await tx.payablePaymentAllocation.deleteMany({
            where: { paymentId: { in: payments.map((p) => p.id) } },
          });
        }
        await tx.payablePaymentAllocation.deleteMany({
          where: { installment: { payableId: { in: payableIds } } },
        });
        await tx.payablePayment.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.payableInstallment.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.businessExpense.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.payable.deleteMany({ where: { id: { in: payableIds } } });
      }
    }
    if (created.supplierIds.length) {
      await tx.supplier.deleteMany({ where: { id: { in: created.supplierIds } } });
    }
    if (created.exchangeRateIds.length) {
      await tx.exchangeRate.deleteMany({ where: { id: { in: created.exchangeRateIds } } });
    }
    if (created.sessionIds.length) {
      await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashRegisterSession.deleteMany({ where: { id: { in: created.sessionIds } } });
    }
  });
  if (created.employeeIds.length) await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  if (created.userIds.length) {
    await prisma.uploadedFile.deleteMany({ where: { uploadedById: { in: created.userIds } } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) {
    await prisma.uploadedFile.deleteMany({ where: { branchId: { in: created.branchIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.userIds = [];
  created.branchIds = [];
  created.sessionIds = [];
  created.expenseIds = [];
  created.employeeIds = [];
  created.supplierIds = [];
  created.payableIds = [];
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
  rmSync(uploadDir, { recursive: true, force: true });
});

describe('expense routes and private uploads', () => {
  it('registers a cash expense with journal entry and reduces expected cash on close', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const session = await openSession(auth, branch.id, '100.00', '0.00');

    const response = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        branchId: branch.id,
        cashSessionId: session.id,
        expenseDate: '2026-12-19',
        category: 'Combustible',
        expenseAcctCode: '5201.05',
        paymentAcctCode: '1101.01',
        description: 'Gasolina para moto de entregas',
        currency: 'NIO',
        amountOriginal: '20.00',
      });
    expect(response.status).toBe(201);
    expect(response.body.expense).toMatchObject({
      branchId: branch.id,
      cashSessionId: session.id,
      expenseDate: '2026-12-19',
      currency: 'NIO',
      amountOriginal: '20.00',
      amountBaseNio: '20.00',
      exchangeRate: '1.0000',
    });
    const expenseId = response.body.expense.id as string;
    created.expenseIds.push(expenseId);

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: response.body.expense.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.sourceModule).toBe('EXPENSE');
    expect(entry.sourceId).toBe(expenseId);
    expect(entry.lines).toHaveLength(2);
    const expenseLine = entry.lines.find((line) => line.account.code === '5201.05');
    const cashLine = entry.lines.find((line) => line.account.code === '1101.01');
    expect(expenseLine?.debitBase.toFixed(2)).toBe('20.00');
    expect(cashLine?.creditBase.toFixed(2)).toBe('20.00');

    const list = await request(app)
      .get(`/api/v1/expenses?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.expenses.some((item: { id: string }) => item.id === expenseId)).toBe(true);

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '80.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('80.00');
    expect(close.body.session.varianceNio).toBe('0.00');
  });

  it('converts a USD bank expense with the Soft-Guard rate and posts to bank USD', async () => {
    const branch = await mainBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador.user, branch.id);
    const response = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        branchId: branch.id,
        expenseDate: '2026-12-19',
        category: 'Publicidad',
        expenseAcctCode: '5201.01',
        paymentAcctCode: '1102.02',
        description: 'Pauta publicitaria en redes',
        currency: 'USD',
        amountOriginal: '10.00',
      });
    expect(response.status).toBe(201);
    expect(response.body.expense.amountBaseNio).toBe('366.24');
    expect(response.body.expense.exchangeRate).toBe('36.6243');
    created.expenseIds.push(response.body.expense.id);
    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: response.body.expense.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    const bankLine = entry.lines.find((line) => line.account.code === '1102.02');
    expect(bankLine?.creditBase.toFixed(2)).toBe('366.24');
    expect(bankLine?.amountOriginal?.toFixed(2)).toBe('10.00');
  });

  it('enforces role, branch and cash-session rules for expenses', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cashier = await makeUser('CAJERO', [main.id], true);
    const otherCashier = await makeUser('CAJERO', [main.id], true);
    const operador = await makeUser('OPERADOR_BODEGA', [main.id]);
    const auth = tokenFor(cashier.user, main.id, cashier.employeeId);
    const otherAuth = tokenFor(otherCashier.user, main.id, otherCashier.employeeId);
    const session = await openSession(auth, main.id);

    const base = {
      branchId: main.id,
      cashSessionId: session.id,
      expenseDate: '2026-12-19',
      category: 'Empaque',
      expenseAcctCode: '5201.01',
      paymentAcctCode: '1101.01',
      description: 'Compra de bolsas y cinta',
      currency: 'NIO',
      amountOriginal: '15.00',
    };

    const forbiddenRole = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', tokenFor(operador.user, main.id))
      .send(base);
    expect(forbiddenRole.status).toBe(403);

    const forbiddenBranch = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, branchId: other.id, cashSessionId: undefined, paymentAcctCode: '1102.01' });
    expect(forbiddenBranch.status).toBe(403);
    expect(forbiddenBranch.body.error).toBe('BRANCH_FORBIDDEN');

    const foreignSession = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', otherAuth)
      .send(base);
    expect(foreignSession.status).toBe(403);
    expect(foreignSession.body.error).toBe('CASH_SESSION_FORBIDDEN');

    const missingSession = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, cashSessionId: undefined });
    expect(missingSession.status).toBe(422);
    expect(missingSession.body.error).toBe('CASH_SESSION_REQUIRED');

    const sessionNotApplicable = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, paymentAcctCode: '1102.01' });
    expect(sessionNotApplicable.status).toBe(422);
    expect(sessionNotApplicable.body.error).toBe('CASH_SESSION_NOT_APPLICABLE');

    const wrongCurrency = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, currency: 'USD' });
    expect(wrongCurrency.status).toBe(422);
    expect(wrongCurrency.body.error).toBe('PAYMENT_CURRENCY_MISMATCH');

    const wrongAccountType = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, expenseAcctCode: '1104.01' });
    expect(wrongAccountType.status).toBe(422);
    expect(wrongAccountType.body.error).toBe('INVALID_EXPENSE_ACCOUNT');
  });

  it('rejects closed sessions and invalid money or dates', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const session = await openSession(auth, branch.id);
    const close = await request(app)
      .post(`/api/v1/cash-sessions/${session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '100.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    const payload = {
      branchId: branch.id,
      cashSessionId: session.id,
      expenseDate: '2026-12-19',
      category: 'Energía',
      expenseAcctCode: '5201.01',
      paymentAcctCode: '1101.01',
      description: 'Recibo de luz de la oficina',
      currency: 'NIO',
      amountOriginal: '30.00',
    };
    const closed = await request(app).post('/api/v1/expenses').set('Authorization', auth).send(payload);
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe('CASH_SESSION_CLOSED');
    const badDate = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...payload, expenseDate: '2026-02-30' });
    expect(badDate.status).toBe(400);
    const zeroAmount = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...payload, amountOriginal: '0.00' });
    expect(zeroAmount.status).toBe(400);
  });

  it('uploads private JPEG/WebP receipts and requires authentication to read them', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const upload = await request(app)
      .post(`/api/v1/uploads?branchId=${branch.id}`)
      .set('Authorization', auth)
      .set('Content-Type', 'image/jpeg')
      .send(jpeg);
    expect(upload.status).toBe(201);
    expect(upload.body.upload).toMatchObject({ mimeType: 'image/jpeg', size: jpeg.length });
    expect(upload.body.upload.url).toMatch(/^\/api\/v1\/uploads\/[0-9a-f-]{36}\.jpg$/);

    const noAuth = await request(app).get(upload.body.upload.url);
    expect(noAuth.status).toBe(401);
    const download = await request(app).get(upload.body.upload.url).set('Authorization', auth);
    expect(download.status).toBe(200);
    expect(Buffer.from(download.body)).toEqual(jpeg);

    const operador = await makeUser('OPERADOR_BODEGA', [branch.id]);
    const forbiddenUpload = await request(app)
      .post(`/api/v1/uploads?branchId=${branch.id}`)
      .set('Authorization', tokenFor(operador.user, branch.id))
      .set('Content-Type', 'image/jpeg')
      .send(jpeg);
    expect(forbiddenUpload.status).toBe(403);

    const fake = await request(app)
      .post(`/api/v1/uploads?branchId=${branch.id}`)
      .set('Authorization', auth)
      .set('Content-Type', 'image/jpeg')
      .send(Buffer.from('not-an-image'));
    expect(fake.status).toBe(422);
    expect(fake.body.error).toBe('INVALID_IMAGE');

    const tooLarge = await request(app)
      .post(`/api/v1/uploads?branchId=${branch.id}`)
      .set('Authorization', auth)
      .set('Content-Type', 'image/jpeg')
      .send(Buffer.concat([jpeg, Buffer.alloc(2 * 1024 * 1024)]));
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.error).toBe('PAYLOAD_TOO_LARGE');
  });

  it('crea gasto CxP con proveedor, factura y cuotas en una transaccion', async () => {
    const branch = await mainBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador.user, branch.id);
    const supplier = await makeSupplier('USD');
    const rate = await ensureExchangeRate('2026-12-10', '36.7000');
    const expectedBase = roundHalfUp(toDecimal('100.00').mul(rate));

    const response = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        branchId: branch.id,
        expenseDate: '2026-12-10',
        category: 'Mercadería',
        expenseAcctCode: '5201.01',
        paymentAcctCode: '2101.01',
        description: 'Compra a proveedor con cuotas',
        currency: 'USD',
        amountOriginal: '100.00',
        payable: {
          supplierId: supplier.id,
          invoiceNumber: 'FAC-100',
          installments: [
            { dueDate: '2027-01-10', amountOriginal: '60.00' },
            { dueDate: '2027-02-10', amountOriginal: '40.00' },
          ],
        },
      });
    expect(response.status).toBe(201);
    const expenseId = response.body.expense.id as string;
    created.expenseIds.push(expenseId);
    expect(typeof response.body.expense.payableId).toBe('string');
    const payableId = response.body.expense.payableId as string;
    created.payableIds.push(payableId);
    const journalEntryId = response.body.journalEntryId as string;

    const stored = await prisma.businessExpense.findUniqueOrThrow({ where: { id: expenseId } });
    expect(stored.payableId).toBe(payableId);
    expect(stored.journalEntryId).toBe(journalEntryId);

    const payable = await prisma.payable.findUniqueOrThrow({
      where: { id: payableId },
      include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    });
    expect(payable.supplierId).toBe(supplier.id);
    expect(payable.branchId).toBe(branch.id);
    expect(payable.invoiceNumber).toBe('FAC-100');
    expect(payable.currency).toBe('USD');
    expect(payable.exchangeRate.toFixed(4)).toBe(rate);
    expect(payable.totalOriginal.toFixed(2)).toBe('100.00');
    expect(payable.totalBaseNio.toFixed(2)).toBe(expectedBase.toFixed(2));
    expect(payable.paidBaseNio.toFixed(2)).toBe('0.00');
    expect(payable.dueDate.toISOString().slice(0, 10)).toBe('2027-01-10');
    expect(payable.journalEntryId).toBe(journalEntryId);
    expect(
      payable.installments.map((item) => ({
        number: item.installmentNumber,
        dueDate: item.dueDate.toISOString().slice(0, 10),
        amountOriginal: item.amountOriginal.toFixed(2),
      })),
    ).toEqual([
      { number: 1, dueDate: '2027-01-10', amountOriginal: '60.00' },
      { number: 2, dueDate: '2027-02-10', amountOriginal: '40.00' },
    ]);
    const firstBase = roundHalfUp(toDecimal('60.00').mul(rate));
    expect(payable.installments[0].amountBaseNio.toFixed(2)).toBe(firstBase.toFixed(2));
    const installmentBaseSum = payable.installments.reduce(
      (sum, item) => sum.plus(item.amountBaseNio.toFixed(2)),
      toDecimal(0),
    );
    expect(installmentBaseSum.toFixed(2)).toBe(payable.totalBaseNio.toFixed(2));

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.sourceModule).toBe('EXPENSE');
    expect(entry.sourceId).toBe(expenseId);
    expect(entry.lines).toHaveLength(2);
    const expenseLine = entry.lines.find((line) => line.account.code === '5201.01');
    const payableLine = entry.lines.find((line) => line.account.code === '2101.01');
    expect(expenseLine?.debitBase.toFixed(2)).toBe(payable.totalBaseNio.toFixed(2));
    expect(expenseLine?.creditBase.toFixed(2)).toBe('0.00');
    expect(payableLine?.creditBase.toFixed(2)).toBe(payable.totalBaseNio.toFixed(2));
    expect(payableLine?.debitBase.toFixed(2)).toBe('0.00');
    const totalDebit = entry.lines.reduce((sum, line) => sum.plus(line.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry.lines.reduce((sum, line) => sum.plus(line.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EXPENSE_CREATED', entityType: 'BusinessExpense', entityId: expenseId },
    });
    expect(audit?.metadata).toMatchObject({
      payableId,
      supplierId: supplier.id,
      invoiceNumber: 'FAC-100',
    });

    const list = await request(app)
      .get(`/api/v1/expenses?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(list.status).toBe(200);
    const listed = list.body.expenses.find((item: { id: string }) => item.id === expenseId);
    expect(listed?.payableId).toBe(payableId);
  });

  it('absorbe el redondeo en la ultima cuota para cuadrar la base NIO', async () => {
    const branch = await mainBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador.user, branch.id);
    const supplier = await makeSupplier('USD');
    const rate = await ensureExchangeRate('2026-12-10', '36.5555');
    const totalBase = roundHalfUp(toDecimal('100.00').mul(rate));
    const firstBase = roundHalfUp(toDecimal('33.33').mul(rate));

    const response = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        branchId: branch.id,
        expenseDate: '2026-12-10',
        category: 'Mercadería',
        expenseAcctCode: '5201.01',
        paymentAcctCode: '2101.01',
        description: 'Compra CxP con redondeo en cuotas',
        currency: 'USD',
        amountOriginal: '100.00',
        payable: {
          supplierId: supplier.id,
          invoiceNumber: 'FAC-RND',
          installments: [
            { dueDate: '2027-01-10', amountOriginal: '33.33' },
            { dueDate: '2027-02-10', amountOriginal: '33.33' },
            { dueDate: '2027-03-10', amountOriginal: '33.34' },
          ],
        },
      });
    expect(response.status).toBe(201);
    created.expenseIds.push(response.body.expense.id);
    created.payableIds.push(response.body.expense.payableId);
    const payable = await prisma.payable.findUniqueOrThrow({
      where: { id: response.body.expense.payableId },
      include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    });
    const bases = payable.installments.map((item) => item.amountBaseNio.toFixed(2));
    expect(bases).toEqual([
      firstBase.toFixed(2),
      firstBase.toFixed(2),
      totalBase.minus(firstBase).minus(firstBase).toFixed(2),
    ]);
    expect(payable.totalBaseNio.toFixed(2)).toBe(totalBase.toFixed(2));
  });

  it('rechaza gasto CxP sin datos de payable o con datos en pago no CxP', async () => {
    const branch = await mainBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador.user, branch.id);
    const supplier = await makeSupplier('NIO');
    const base = {
      branchId: branch.id,
      expenseDate: '2026-12-10',
      category: 'Mercadería',
      expenseAcctCode: '5201.01',
      description: 'Compra sin datos CxP validos',
      currency: 'NIO',
      amountOriginal: '50.00',
    };

    const missing = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, paymentAcctCode: '2101.01' });
    expect(missing.status).toBe(422);
    expect(missing.body.error).toBe('PAYABLE_DETAILS_REQUIRED');

    const notApplicable = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        ...base,
        paymentAcctCode: '1101.01',
        payable: {
          supplierId: supplier.id,
          invoiceNumber: 'FAC-NA',
          installments: [{ dueDate: '2027-01-10', amountOriginal: '50.00' }],
        },
      });
    expect(notApplicable.status).toBe(422);
    expect(notApplicable.body.error).toBe('PAYABLE_NOT_APPLICABLE');

    expect(
      await prisma.businessExpense.count({ where: { branchId: branch.id, description: base.description } }),
    ).toBe(0);
  });

  it('valida proveedor, suma de cuotas, fechas y factura duplicada sin dejar residuos', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const auth = tokenFor(contador.user, branch.id);
    const supplier = await makeSupplier('USD');
    await ensureExchangeRate('2026-12-10', '36.6243');
    const description = 'Compra CxP con errores de validacion';
    const base = {
      branchId: branch.id,
      expenseDate: '2026-12-10',
      category: 'Mercadería',
      expenseAcctCode: '5201.01',
      paymentAcctCode: '2101.01',
      description,
      currency: 'USD',
      amountOriginal: '100.00',
    };
    const validPayable = {
      supplierId: supplier.id,
      invoiceNumber: 'FAC-ERR',
      installments: [
        { dueDate: '2027-01-10', amountOriginal: '60.00' },
        { dueDate: '2027-02-10', amountOriginal: '40.00' },
      ],
    };
    const expenseCount = () =>
      prisma.businessExpense.count({ where: { branchId: branch.id, description } });
    const branchExpenseCount = () =>
      prisma.businessExpense.count({ where: { branchId: branch.id } });
    const branchEntryCount = () =>
      prisma.journalEntry.count({ where: { branchId: branch.id, sourceModule: 'EXPENSE' } });

    const missingSupplier = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, payable: { ...validPayable, supplierId: 'missing-supplier-id' } });
    expect(missingSupplier.status).toBe(404);
    expect(missingSupplier.body.error).toBe('SUPPLIER_NOT_FOUND');

    const badSum = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        ...base,
        payable: {
          ...validPayable,
          installments: [
            { dueDate: '2027-01-10', amountOriginal: '60.00' },
            { dueDate: '2027-02-10', amountOriginal: '30.00' },
          ],
        },
      });
    expect(badSum.status).toBe(422);
    expect(badSum.body.error).toBe('INSTALLMENT_SUM_MISMATCH');

    const badDueDate = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        ...base,
        payable: {
          ...validPayable,
          installments: [
            { dueDate: '2026-12-01', amountOriginal: '60.00' },
            { dueDate: '2027-02-10', amountOriginal: '40.00' },
          ],
        },
      });
    expect(badDueDate.status).toBe(422);
    expect(badDueDate.body.error).toBe('INVALID_INSTALLMENT_DUE_DATE');

    expect(await expenseCount()).toBe(0);
    expect(await branchExpenseCount()).toBe(0);
    expect(await branchEntryCount()).toBe(0);
    expect(await prisma.payable.count({ where: { supplierId: supplier.id } })).toBe(0);

    const first = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({ ...base, payable: validPayable });
    expect(first.status).toBe(201);
    created.expenseIds.push(first.body.expense.id);
    created.payableIds.push(first.body.expense.payableId);
    expect(await branchExpenseCount()).toBe(1);
    expect(await branchEntryCount()).toBe(1);

    const duplicateDescription = 'Compra CxP duplicada';
    const duplicate = await request(app)
      .post('/api/v1/expenses')
      .set('Authorization', auth)
      .send({
        ...base,
        description: duplicateDescription,
        payable: { ...validPayable, invoiceNumber: ' FAC-ERR ' },
      });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('PAYABLE_DUPLICATE_INVOICE');
    expect(await branchExpenseCount()).toBe(1);
    expect(await branchEntryCount()).toBe(1);
    expect(
      await prisma.businessExpense.count({
        where: { branchId: branch.id, description: duplicateDescription },
      }),
    ).toBe(0);
  });
});
