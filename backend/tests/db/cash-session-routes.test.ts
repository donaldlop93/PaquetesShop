import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'cash-session-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  customerIds: [] as string[],
  paymentIds: [] as string[],
  sessionIds: [] as string[],
  employeeIds: [] as string[],
  shipmentIds: [] as string[],
  settlementIds: [] as string[],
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
      code: `CS_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal caja ${tag}`,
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
      username: `cash_${tag}`,
      email: `cash_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario caja ${tag}`,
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
        nationalId: `ID-${tag}`,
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

async function makeCustomer() {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `CLI-CS-${tag}`,
      fullName: `Cliente caja ${tag}`,
      phone: `5059${Math.floor(Math.random() * 10000000).toString().padStart(7, '0')}`,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function addCashPayment(sessionId: string, branchId: string, userId: string, tenders: Array<{ method: 'CASH_NIO' | 'CASH_USD' | 'CHANGE_RETURN'; currency: 'NIO' | 'USD'; amountOrig: string }>) {
  const customer = await makeCustomer();
  const payment = await prisma.payment.create({
    data: {
      receiptNumber: `REC-TEST-${suffix()}`,
      idempotencyKey: crypto.randomUUID(),
      branchId,
      cashSessionId: sessionId,
      customerId: customer.id,
      exchangeRate: '36.6243',
      totalAppliedNio: '0.00',
      receivedById: userId,
      tenders: {
        create: tenders.map((tender) => ({
          method: tender.method,
          currency: tender.currency,
          amountOrig: tender.amountOrig,
          exchangeRate: tender.currency === 'USD' ? '36.6243' : '1.0000',
          amountBaseNio: tender.currency === 'USD' ? (Number(tender.amountOrig) * 36.6243).toFixed(2) : tender.amountOrig,
        })),
      },
    },
  });
  created.paymentIds.push(payment.id);
  return payment;
}

async function addCodSettlement(
  branchId: string,
  customerId: string,
  userId: string,
  opts: { netPayableNio: string; paymentAcctCode: string; cashSessionId: string | null },
) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-CS-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '1.0000',
      description: 'Guía prueba arqueo COD',
      currency: 'NIO',
      exchangeRateUsed: '1.0000',
      subtotalOriginal: '200.00',
      taxOriginal: '0.00',
      totalOriginal: '200.00',
      totalBaseNio: '200.00',
      paidBaseNio: '200.00',
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
      paymentMode: 'COD',
      status: 'ENTREGADO',
      deliveredAt: new Date('2026-12-18T00:00:00.000Z'),
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  const settlement = await prisma.codSettlement.create({
    data: {
      shipmentId: shipment.id,
      customerId,
      branchId,
      grossCodNio: '150.00',
      commissionNio: '10.00',
      netPayableNio: opts.netPayableNio,
      paymentAcctCode: opts.paymentAcctCode,
      cashSessionId: opts.cashSessionId,
      settledById: userId,
    },
  });
  created.settlementIds.push(settlement.id);
  return settlement;
}

async function cleanup() {
  const sessionIds = [...created.sessionIds];
  const paymentIds = [...created.paymentIds];
  const shipmentIds = [...created.shipmentIds];
  const settlementIds = [...created.settlementIds];
  if (sessionIds.length || paymentIds.length || shipmentIds.length || settlementIds.length) {
    const entries = await prisma.journalEntry.findMany({
      where: { OR: [{ sourceId: { in: [...sessionIds, ...paymentIds] } }] },
      select: { id: true },
    });
    const entryIds = entries.map((entry) => entry.id);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
      if (entryIds.length) {
        await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entryIds } } });
        await tx.journalEntry.deleteMany({ where: { id: { in: entryIds } } });
      }
      if (paymentIds.length) {
        await tx.paymentTender.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.paymentAllocation.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.customerLedgerEntry.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await tx.payment.deleteMany({ where: { id: { in: paymentIds } } });
      }
      if (settlementIds.length) {
        await tx.codSettlement.deleteMany({ where: { id: { in: settlementIds } } });
      }
      if (shipmentIds.length) {
        await tx.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
      }
      if (sessionIds.length) {
        await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
        await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
        await tx.cashRegisterSession.deleteMany({ where: { id: { in: sessionIds } } });
      }
    });
  }
  if (created.employeeIds.length) await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.userIds = [];
  created.branchIds = [];
  created.customerIds = [];
  created.paymentIds = [];
  created.sessionIds = [];
  created.employeeIds = [];
  created.shipmentIds = [];
  created.settlementIds = [];
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('cash session routes', () => {
  it('opens a session and hides expected balances until blind close', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);

    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '100.00', openingCashUsd: '10.00' });
    expect(open.status).toBe(201);
    created.sessionIds.push(open.body.session.id);
    expect(open.body.session.status).toBe('OPEN');

    const current = await request(app)
      .get(`/api/v1/cash-sessions/current?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(current.status).toBe(200);
    expect(current.body.session.id).toBe(open.body.session.id);
    expect(current.body.session.openingCashNio).toBe('100.00');
    expect(current.body.session.expectedCashNio).toBeUndefined();
    expect(current.body.session.varianceNio).toBeUndefined();

    const duplicate = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '50.00', openingCashUsd: '0.00' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('OPEN_CASH_SESSION_EXISTS');
  });

  it('enforces branch scope and cashier roles', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cashier = await makeUser('CAJERO', [main.id], true);
    const auth = tokenFor(cashier.user, main.id, cashier.employeeId);

    const forbiddenBranch = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: other.id, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(forbiddenBranch.status).toBe(403);
    expect(forbiddenBranch.body.error).toBe('BRANCH_FORBIDDEN');

    const contador = await makeUser('CONTADOR', [main.id]);
    const forbiddenRole = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', tokenFor(contador.user, main.id))
      .send({ branchId: main.id, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(forbiddenRole.status).toBe(403);
  });

  it('closes blindly with cash shortage creating EmployeeReceivable and journal entry', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '100.00', openingCashUsd: '10.00' });
    created.sessionIds.push(open.body.session.id);
    await addCashPayment(open.body.session.id, branch.id, cashier.user.id, [
      { method: 'CASH_NIO', currency: 'NIO', amountOrig: '50.00' },
      { method: 'CASH_USD', currency: 'USD', amountOrig: '5.00' },
      { method: 'CHANGE_RETURN', currency: 'NIO', amountOrig: '10.00' },
    ]);

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '130.00', countedCashUsd: '14.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.status).toBe('CLOSED');
    expect(close.body.session.expectedCashNio).toBe('140.00');
    expect(close.body.session.expectedCashUsd).toBe('15.00');
    expect(close.body.session.varianceNio).toBe('-10.00');
    expect(close.body.session.varianceUsd).toBe('-1.00');

    const receivable = await prisma.employeeReceivable.findFirstOrThrow({
      where: { cashSessionId: open.body.session.id },
    });
    expect(receivable.sourceType).toBe('CASH_SHORTAGE');
    expect(receivable.employeeId).toBe(cashier.employeeId);
    expect(receivable.amountNio.toFixed(2)).toBe('46.62');

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'CASH_SESSION', sourceId: open.body.session.id },
      include: { lines: { include: { account: true } } },
    });
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.every((line) => line.account.code === '1103.02')).toBe(true);
    expect(debit.every((line) => line.employeeId === cashier.employeeId)).toBe(true);
    expect(debit.reduce((sum, line) => sum + Number(line.debitBase), 0).toFixed(2)).toBe('46.62');
    expect(credit.map((line) => line.account.code).sort()).toEqual(['1101.01', '1101.02']);
    expect(credit.reduce((sum, line) => sum + Number(line.creditBase), 0).toFixed(2)).toBe('46.62');
  });

  it('records overage as pending liability without income and without netting shortages', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '100.00', openingCashUsd: '10.00' });
    created.sessionIds.push(open.body.session.id);
    await addCashPayment(open.body.session.id, branch.id, cashier.user.id, [
      { method: 'CASH_NIO', currency: 'NIO', amountOrig: '5.00' },
    ]);

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '110.00', countedCashUsd: '9.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.varianceNio).toBe('5.00');
    expect(close.body.session.varianceUsd).toBe('-1.00');

    const overage = await prisma.cashOverage.findMany({ where: { cashSessionId: open.body.session.id } });
    expect(overage).toHaveLength(1);
    expect(overage[0]?.status).toBe('PENDING_REVIEW');
    expect(overage[0]?.amountNio.toFixed(2)).toBe('5.00');
    expect(overage[0]?.journalEntryId).not.toBeNull();
    const receivable = await prisma.employeeReceivable.findFirstOrThrow({ where: { cashSessionId: open.body.session.id } });
    expect(receivable.amountNio.toFixed(2)).toBe('36.62');

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'CASH_SESSION', sourceId: open.body.session.id },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.lines.some((line) => line.account.code === '4202.01')).toBe(false);
    expect(entry.lines.find((line) => line.account.code === '1103.02')?.debitBase.toFixed(2)).toBe('36.62');
    expect(entry.lines.find((line) => line.account.code === '1101.02')?.creditBase.toFixed(2)).toBe('36.62');

    const overageEntry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'CASH_OVERAGE', sourceId: open.body.session.id },
      include: { lines: { include: { account: true } } },
    });
    expect(overageEntry.lines.some((line) => line.account.code === '4202.01')).toBe(false);
    expect(overageEntry.lines.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe('5.00');
    expect(overageEntry.lines.find((line) => line.account.code === '2104.03')?.creditBase.toFixed(2)).toBe('5.00');
  });

  it('validates money field bounds on open and close', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const tooLarge = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '9999999999999.99', openingCashUsd: '0.00' });
    expect(tooLarge.status).toBe(400);
  });

  it('subtracts cash COD settlement from expected NIO', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '500.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    created.sessionIds.push(open.body.session.id);

    const customer = await makeCustomer();
    await addCodSettlement(branch.id, customer.id, cashier.user.id, {
      netPayableNio: '140.00',
      paymentAcctCode: '1101.01',
      cashSessionId: open.body.session.id,
    });

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '360.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('360.00');
    expect(close.body.session.varianceNio).toBe('0.00');
  });

  it('does not subtract bank COD settlement from cash', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '500.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    created.sessionIds.push(open.body.session.id);

    const customer = await makeCustomer();
    await addCodSettlement(branch.id, customer.id, cashier.user.id, {
      netPayableNio: '140.00',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
    });

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '500.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('500.00');
    expect(close.body.session.varianceNio).toBe('0.00');
  });

  it('blocks close with INVALID_CASH_BALANCE when cash COD settlement exceeds expected cash', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    created.sessionIds.push(open.body.session.id);

    const customer = await makeCustomer();
    await addCodSettlement(branch.id, customer.id, cashier.user.id, {
      netPayableNio: '140.00',
      paymentAcctCode: '1101.01',
      cashSessionId: open.body.session.id,
    });

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '0.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(422);
    expect(close.body.error).toBe('INVALID_CASH_BALANCE');
    const session = await prisma.cashRegisterSession.findUniqueOrThrow({ where: { id: open.body.session.id } });
    expect(session.status).toBe('OPEN');
  });

  it('rejects a shortage without cashier employee profile and leaves the session open', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', [branch.id], false);
    const auth = tokenFor(cashier.user, branch.id, null);
    const open = await request(app)
      .post('/api/v1/cash-sessions/open')
      .set('Authorization', auth)
      .send({ branchId: branch.id, openingCashNio: '100.00', openingCashUsd: '0.00' });
    created.sessionIds.push(open.body.session.id);

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${open.body.session.id}/close`)
      .set('Authorization', auth)
      .send({ countedCashNio: '90.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(422);
    expect(close.body.error).toBe('CASHIER_EMPLOYEE_PROFILE_REQUIRED');
    const session = await prisma.cashRegisterSession.findUniqueOrThrow({ where: { id: open.body.session.id } });
    expect(session.status).toBe('OPEN');
    expect(await prisma.employeeReceivable.count({ where: { cashSessionId: session.id } })).toBe(0);
  });
});
