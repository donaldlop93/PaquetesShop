import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'payment-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  paymentIds: [] as string[],
  sessionIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

async function makeUser(role: UserRole, branchId: string) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `pay_${tag}`,
      email: `pay_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario pago ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeCustomer(overrides: { creditEnabled?: boolean; creditLimitNio?: string } = {}) {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `CLI-PAY-${tag}`,
      fullName: `Cliente pago ${tag}`,
      phone: `5058${Math.floor(Math.random() * 10000000).toString().padStart(7, '0')}`,
      ...overrides,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function createShipment(auth: string, branchId: string, customerId: string, weightLb = '1') {
  const tariff = await prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
  const response = await request(app)
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      customerId,
      tariffId: tariff.id,
      weightLb,
      description: 'Paquete de prueba pagos',
      paymentMode: 'FREIGHT_COLLECT',
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; totalBaseNio: string; trackingCode: string };
}

async function createShipmentFixture(
  branchId: string,
  customerId: string,
  userId: string,
  opts: {
    paymentMode: 'COD' | 'FREIGHT_COLLECT';
    totalBaseNio: string;
    codAmountNio?: string;
    subtotalOriginal?: string;
    taxOriginal?: string;
    isTaxableSnapshot?: boolean;
    currency?: 'NIO' | 'USD';
    exchangeRateUsed?: string;
  },
) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-T2-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '1.0000',
      description: 'Guía prueba COD T2',
      currency: opts.currency ?? 'NIO',
      exchangeRateUsed: opts.exchangeRateUsed ?? '1.0000',
      subtotalOriginal: opts.subtotalOriginal ?? opts.totalBaseNio,
      taxOriginal: opts.taxOriginal ?? '0.00',
      totalOriginal: opts.totalBaseNio,
      totalBaseNio: opts.totalBaseNio,
      paidBaseNio: '0.00',
      codAmountNio: opts.codAmountNio ?? '0.00',
      codCollectedNio: '0.00',
      isTaxableSnapshot: opts.isTaxableSnapshot ?? false,
      paymentMode: opts.paymentMode,
      status: 'REGISTRADO',
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

async function openSession(auth: string, branchId: string) {
  const response = await request(app)
    .post('/api/v1/cash-sessions/open')
    .set('Authorization', auth)
    .send({ branchId, openingCashNio: '0.00', openingCashUsd: '0.00' });
  expect(response.status).toBe(201);
  created.sessionIds.push(response.body.session.id);
  return response.body.session.id as string;
}

function money(value: number) {
  return value.toFixed(2);
}

async function cleanup() {
  const sessionIds = [...created.sessionIds];
  const paymentIds = [...created.paymentIds];
  const shipmentIds = [...created.shipmentIds];
  const entries = await prisma.journalEntry.findMany({
    where: {
      OR: [
        ...(sessionIds.length || paymentIds.length ? [{ sourceId: { in: [...sessionIds, ...paymentIds] } }] : []),
        ...(shipmentIds.length ? [{ sourceId: { in: shipmentIds } }] : []),
      ],
    },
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
      await tx.customerLedgerEntry.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentAllocation.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.paymentTender.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await tx.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    if (sessionIds.length) {
      await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
      await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
      await tx.cashRegisterSession.deleteMany({ where: { id: { in: sessionIds } } });
    }
    if (shipmentIds.length) {
      await tx.customerLedgerEntry.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.paymentAllocation.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.codSettlement.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.shipmentEvent.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.shipmentIncident.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
    }
    if (created.customerIds.length) {
      await tx.customerLedgerEntry.deleteMany({ where: { customerId: { in: created.customerIds } } });
      await tx.customer.deleteMany({ where: { id: { in: created.customerIds } } });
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
  created.customerIds = [];
  created.shipmentIds = [];
  created.paymentIds = [];
  created.sessionIds = [];
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('payment routes', () => {
  it('records a mixed payment with change, updates balances/accounting and is idempotent', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const s1 = await createShipment(auth, branch.id, customer.id, '1');
    const s2 = await createShipment(auth, branch.id, customer.id, '2');
    const total = Number(s1.totalBaseNio) + Number(s2.totalBaseNio);
    const usdBase = Math.round(5 * 36.6243 * 100) / 100;
    const nioTender = total - usdBase + 10;
    const key = crypto.randomUUID();
    const body = {
      idempotencyKey: key,
      cashSessionId: sessionId,
      customerId: customer.id,
      allocations: [
        { shipmentId: s1.id, amountBaseNio: s1.totalBaseNio },
        { shipmentId: s2.id, amountBaseNio: s2.totalBaseNio },
      ],
      tenders: [
        { method: 'CASH_USD', currency: 'USD', amountOrig: '5.00' },
        { method: 'CASH_NIO', currency: 'NIO', amountOrig: money(nioTender) },
        { method: 'CHANGE_RETURN', currency: 'NIO', amountOrig: '10.00' },
      ],
    };

    const response = await request(app).post('/api/v1/payments').set('Authorization', auth).send(body);
    expect(response.status).toBe(201);
    created.paymentIds.push(response.body.payment.id);
    expect(response.body.payment.totalAppliedNio).toBe(money(total));
    expect(response.body.payment.totalTenderedNio).toBe(money(total));
    expect(response.body.payment.creditAmountNio).toBe('0.00');
    expect(response.body.payment.tenders).toHaveLength(3);

    const updated1 = await prisma.shipment.findUniqueOrThrow({ where: { id: s1.id } });
    const updated2 = await prisma.shipment.findUniqueOrThrow({ where: { id: s2.id } });
    expect(updated1.paidBaseNio.toFixed(2)).toBe(s1.totalBaseNio);
    expect(updated2.paidBaseNio.toFixed(2)).toBe(s2.totalBaseNio);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'PAYMENT', sourceId: response.body.payment.id },
      include: { lines: { include: { account: true } } },
    });
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe(money(nioTender));
    expect(debit.find((line) => line.account.code === '1101.02')?.debitBase.toFixed(2)).toBe(money(usdBase));
    expect(credit.find((line) => line.account.code === '1101.01')?.creditBase.toFixed(2)).toBe('10.00');
    expect(credit.find((line) => line.account.code === '1103.01')?.creditBase.toFixed(2)).toBe(money(total));
    expect(debit.reduce((sum, line) => sum + Number(line.debitBase), 0).toFixed(2)).toBe(
      credit.reduce((sum, line) => sum + Number(line.creditBase), 0).toFixed(2),
    );

    const replay = await request(app).post('/api/v1/payments').set('Authorization', auth).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.payment.id).toBe(response.body.payment.id);
    expect(await prisma.payment.count({ where: { idempotencyKey: key } })).toBe(1);

    const conflict = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({ ...body, tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: money(total) }] });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('allows transfer-only payment without a cash session and rejects missing reference', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const customer = await makeCustomer();
    const shipment = await createShipment(auth, branch.id, customer.id, '1');

    const invalid = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: shipment.totalBaseNio }],
        tenders: [{ method: 'TRANSFER_NIO', currency: 'NIO', amountOrig: shipment.totalBaseNio }],
      });
    expect(invalid.status).toBe(400);

    const response = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: shipment.totalBaseNio }],
        tenders: [
          {
            method: 'TRANSFER_NIO',
            currency: 'NIO',
            amountOrig: shipment.totalBaseNio,
            referenceCode: 'TRX-12345',
          },
        ],
      });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    created.paymentIds.push(response.body.payment.id);
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'PAYMENT', sourceId: response.body.payment.id },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.lines.find((line) => line.debitBase.gt(0))?.account.code).toBe('1102.01');
  });

  it('handles partial payment with credit, applies later payments to CxC and audits ADMIN overdue exception', async () => {
    const branch = await mainBranch();
    const admin = await makeUser('ADMIN', branch.id);
    const cashier = await makeUser('CAJERO', branch.id);
    const adminAuth = tokenFor(admin, branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const shipment = await createShipment(auth, branch.id, customer.id, '1');
    const creditNeeded = Number(shipment.totalBaseNio) - 50;

    const partial = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: shipment.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '50.00' }],
        useCredit: true,
      });
    expect(partial.status).toBe(201);
    created.paymentIds.push(partial.body.payment.id);
    expect(partial.body.payment.creditAmountNio).toBe(money(creditNeeded));
    expect(partial.body.payment.totalTenderedNio).toBe('50.00');
    const firstShipment = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(firstShipment.paidBaseNio.toFixed(2)).toBe('50.00');
    const ledger = await prisma.customerLedgerEntry.findFirstOrThrow({ where: { paymentId: partial.body.payment.id } });
    expect(ledger.balanceNio.toFixed(2)).toBe(money(creditNeeded));
    expect(ledger.status).toBe('OPEN');
    expect(ledger.dueDate).not.toBeNull();
    const dueDiffDays = Math.round((ledger.dueDate!.getTime() - Date.now()) / 86400000);
    expect(dueDiffDays).toBeGreaterThanOrEqual(29);
    expect(dueDiffDays).toBeLessThanOrEqual(31);

    const settle = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: money(creditNeeded) }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: money(creditNeeded) }],
      });
    expect(settle.status, JSON.stringify(settle.body)).toBe(201);
    created.paymentIds.push(settle.body.payment.id);
    const paidLedger = await prisma.customerLedgerEntry.findUniqueOrThrow({ where: { id: ledger.id } });
    expect(paidLedger.balanceNio.toFixed(2)).toBe('0.00');
    expect(paidLedger.status).toBe('PAID');

    const shipment2 = await createShipment(auth, branch.id, customer.id, '1');
    const credit2 = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment2.id, amountBaseNio: shipment2.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '10.00' }],
        useCredit: true,
      });
    expect(credit2.status).toBe(201);
    created.paymentIds.push(credit2.body.payment.id);
    const overdueLedger = await prisma.customerLedgerEntry.findFirstOrThrow({ where: { paymentId: credit2.body.payment.id } });
    await prisma.customerLedgerEntry.update({
      where: { id: overdueLedger.id },
      data: { dueDate: new Date(Date.now() - 86400000), status: 'OVERDUE' },
    });

    const shipment3 = await createShipment(auth, branch.id, customer.id, '1');
    const blockedBody = {
      idempotencyKey: crypto.randomUUID(),
      cashSessionId: sessionId,
      customerId: customer.id,
      allocations: [{ shipmentId: shipment3.id, amountBaseNio: shipment3.totalBaseNio }],
      tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '10.00' }],
      useCredit: true,
    };
    const blocked = await request(app).post('/api/v1/payments').set('Authorization', auth).send(blockedBody);
    expect(blocked.status).toBe(422);
    expect(blocked.body.error).toBe('OVERDUE_CREDIT_BLOCKED');

    const forbiddenException = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({ ...blockedBody, idempotencyKey: crypto.randomUUID(), creditExceptionReason: 'Autorizacion cajero' });
    expect(forbiddenException.status).toBe(422);
    expect(forbiddenException.body.error).toBe('CREDIT_EXCEPTION_FORBIDDEN');

    const exception = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', adminAuth)
      .send({ ...blockedBody, idempotencyKey: crypto.randomUUID(), creditExceptionReason: 'Autorizacion gerencia caso 42' });
    expect(exception.status).toBe(201);
    created.paymentIds.push(exception.body.payment.id);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'CREDIT_EXCEPTION_APPROVED', entityId: exception.body.payment.id },
    });
    expect(audit).not.toBeNull();
  });

  it('rejects credit when disabled or over limit and keeps failed requests atomic', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const disabled = await makeCustomer();
    const shipment = await createShipment(auth, branch.id, disabled.id, '1');
    const disabledResponse = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: disabled.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: shipment.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '10.00' }],
        useCredit: true,
      });
    expect(disabledResponse.status).toBe(422);
    expect(disabledResponse.body.error).toBe('CREDIT_NOT_ENABLED');

    const limited = await makeCustomer({ creditEnabled: true, creditLimitNio: '10.00' });
    const shipment2 = await createShipment(auth, branch.id, limited.id, '1');
    const limitResponse = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: limited.id,
        allocations: [{ shipmentId: shipment2.id, amountBaseNio: shipment2.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '10.00' }],
        useCredit: true,
      });
    expect(limitResponse.status).toBe(422);
    expect(limitResponse.body.error).toBe('CREDIT_LIMIT_EXCEEDED');
    expect(await prisma.payment.count({ where: { customerId: { in: [disabled.id, limited.id] } } })).toBe(0);
  });

  it('rejects FX-underpaid/overpaid USD residuals and changed idempotency intent', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const shipment = await createShipment(auth, branch.id, customer.id, '1');
    const total = shipment.totalBaseNio;

    const underpaid = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: total }],
        tenders: [{ method: 'CASH_USD', currency: 'USD', amountOrig: '5.00' }],
      });
    expect(underpaid.status).toBe(422);
    expect(underpaid.body.error).toBe('UNDERPAYMENT_FX');

    const overpaid = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: total }],
        tenders: [{ method: 'CASH_USD', currency: 'USD', amountOrig: '10.00' }],
      });
    expect(overpaid.status).toBe(422);
    expect(overpaid.body.error).toBe('OVERPAYMENT');

    const key = crypto.randomUUID();
    const baseBody = {
      idempotencyKey: key,
      cashSessionId: sessionId,
      customerId: customer.id,
      allocations: [{ shipmentId: shipment.id, amountBaseNio: '0.50' }],
      tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '0.50' }],
    };
    const createdPayment = await request(app).post('/api/v1/payments').set('Authorization', auth).send(baseBody);
    expect(createdPayment.status, JSON.stringify(createdPayment.body)).toBe(201);
    created.paymentIds.push(createdPayment.body.payment.id);

    const changedIntent = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({ ...baseBody, useCredit: true, creditExceptionReason: 'cambio posterior' });
    expect(changedIntent.status).toBe(409);
    expect(changedIntent.body.error).toBe('IDEMPOTENCY_CONFLICT');

    const changedBranch = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({ ...baseBody, branchId: 'otra-sucursal' });
    expect(changedBranch.status).toBe(409);
    expect(changedBranch.body.error).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('allows full credit without tenders and rejects new credit over an existing ledger balance', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const shipment = await createShipment(auth, branch.id, customer.id, '1');

    const fullCredit = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: shipment.totalBaseNio }],
        tenders: [],
        useCredit: true,
      });
    expect(fullCredit.status, JSON.stringify(fullCredit.body)).toBe(201);
    created.paymentIds.push(fullCredit.body.payment.id);
    expect(fullCredit.body.payment.creditAmountNio).toBe(shipment.totalBaseNio);
    expect(fullCredit.body.payment.tenders).toHaveLength(0);

    const sessionId = await openSession(auth, branch.id);
    const secondShipment = await createShipment(auth, branch.id, customer.id, '1');
    const stackedCredit = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: '10.00' }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '5.00' }],
        useCredit: true,
      });
    expect(stackedCredit.status).toBe(422);
    expect(stackedCredit.body.error).toBe('CREDIT_ON_EXISTING_BALANCE');
    expect(await prisma.payment.count({ where: { customerId: customer.id } })).toBe(1);
    expect(secondShipment.id).toBeTruthy();
  });

  it('applies cash to the oldest customer ledger entry even when it belongs to another shipment', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const olderShipment = await createShipment(auth, branch.id, customer.id, '1');
    const newerShipment = await createShipment(auth, branch.id, customer.id, '2');

    const createCredit = async (shipmentId: string, total: string) => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', auth)
        .send({
          idempotencyKey: crypto.randomUUID(),
          customerId: customer.id,
          allocations: [{ shipmentId, amountBaseNio: total }],
          tenders: [],
          useCredit: true,
        });
      expect(response.status, JSON.stringify(response.body)).toBe(201);
      created.paymentIds.push(response.body.payment.id);
      return prisma.customerLedgerEntry.findFirstOrThrow({ where: { paymentId: response.body.payment.id } });
    };
    const olderLedger = await createCredit(olderShipment.id, olderShipment.totalBaseNio);
    const newerLedger = await createCredit(newerShipment.id, newerShipment.totalBaseNio);
    await prisma.customerLedgerEntry.update({
      where: { id: olderLedger.id },
      data: { dueDate: new Date(Date.now() - 86400000), status: 'OVERDUE' },
    });

    const settleNewer = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: newerShipment.id, amountBaseNio: olderShipment.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: olderShipment.totalBaseNio }],
      });
    expect(settleNewer.status, JSON.stringify(settleNewer.body)).toBe(201);
    created.paymentIds.push(settleNewer.body.payment.id);
    const paidOlder = await prisma.customerLedgerEntry.findUniqueOrThrow({ where: { id: olderLedger.id } });
    const stillOpenNewer = await prisma.customerLedgerEntry.findUniqueOrThrow({ where: { id: newerLedger.id } });
    expect(paidOlder.balanceNio.toFixed(2)).toBe('0.00');
    expect(paidOlder.status).toBe('PAID');
    expect(stillOpenNewer.balanceNio.toFixed(2)).toBe(newerLedger.balanceNio.toFixed(2));
  });

  it('validates customer batch, allocation balance, cash session and branch scope', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customerA = await makeCustomer();
    const customerB = await makeCustomer();
    const shipmentA = await createShipment(auth, branch.id, customerA.id, '1');
    const shipmentB = await createShipment(auth, branch.id, customerB.id, '1');

    const mixed = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customerA.id,
        allocations: [
          { shipmentId: shipmentA.id, amountBaseNio: shipmentA.totalBaseNio },
          { shipmentId: shipmentB.id, amountBaseNio: shipmentB.totalBaseNio },
        ],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: money(Number(shipmentA.totalBaseNio) + Number(shipmentB.totalBaseNio)) }],
      });
    expect(mixed.status).toBe(422);
    expect(mixed.body.error).toBe('MIXED_CUSTOMER_BATCH');

    const tooMuch = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customerA.id,
        allocations: [{ shipmentId: shipmentA.id, amountBaseNio: money(Number(shipmentA.totalBaseNio) + 1) }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: money(Number(shipmentA.totalBaseNio) + 1) }],
      });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.body.error).toBe('ALLOCATION_EXCEEDS_BALANCE');

    const noSession = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        customerId: customerA.id,
        allocations: [{ shipmentId: shipmentA.id, amountBaseNio: shipmentA.totalBaseNio }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: shipmentA.totalBaseNio }],
      });
    expect(noSession.status).toBe(422);
    expect(noSession.body.error).toBe('CASH_SESSION_REQUIRED');

    const changeTooBig = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customerA.id,
        allocations: [{ shipmentId: shipmentA.id, amountBaseNio: shipmentA.totalBaseNio }],
        tenders: [
          { method: 'CASH_NIO', currency: 'NIO', amountOrig: '10.00' },
          { method: 'CHANGE_RETURN', currency: 'NIO', amountOrig: '20.00' },
        ],
      });
    expect(changeTooBig.status).toBe(422);
    expect(changeTooBig.body.error).toBe('INVALID_TENDER');
  });

  it('collects full COD at counter and credits 2103.01 liability', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const shipment = await createShipmentFixture(branch.id, customer.id, cashier.id, {
      paymentMode: 'COD',
      totalBaseNio: '200.00',
      codAmountNio: '150.00',
    });

    const response = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: '350.00' }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '350.00' }],
      });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    created.paymentIds.push(response.body.payment.id);
    expect(response.body.payment.totalAppliedNio).toBe('350.00');

    const updated = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(updated.paidBaseNio.toFixed(2)).toBe('200.00');
    expect(updated.codCollectedNio.toFixed(2)).toBe('150.00');
    expect(await prisma.customerLedgerEntry.count({ where: { shipmentId: shipment.id } })).toBe(0);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'PAYMENT', sourceId: response.body.payment.id },
      include: { lines: { include: { account: true } } },
    });
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe('350.00');
    expect(credit.find((line) => line.account.code === '4101.02')?.creditBase.toFixed(2)).toBe('200.00');
    expect(credit.find((line) => line.account.code === '2103.01')?.creditBase.toFixed(2)).toBe('150.00');
    expect(credit.find((line) => line.account.code === '1103.01')).toBeUndefined();
    expect(debit.reduce((sum, line) => sum + Number(line.debitBase), 0).toFixed(2)).toBe(
      credit.reduce((sum, line) => sum + Number(line.creditBase), 0).toFixed(2),
    );
  });

  it('splits freight tax and COD liability for taxable COD shipments', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const shipment = await createShipmentFixture(branch.id, customer.id, cashier.id, {
      paymentMode: 'COD',
      totalBaseNio: '230.00',
      codAmountNio: '100.00',
      subtotalOriginal: '200.00',
      taxOriginal: '30.00',
      isTaxableSnapshot: true,
    });

    const response = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: '330.00' }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '330.00' }],
      });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    created.paymentIds.push(response.body.payment.id);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'PAYMENT', sourceId: response.body.payment.id },
      include: { lines: { include: { account: true } } },
    });
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(credit.find((line) => line.account.code === '4101.02')?.creditBase.toFixed(2)).toBe('200.00');
    expect(credit.find((line) => line.account.code === '2102.01')?.creditBase.toFixed(2)).toBe('30.00');
    expect(credit.find((line) => line.account.code === '2103.01')?.creditBase.toFixed(2)).toBe('100.00');
    expect(entry.lines.find((line) => line.debitBase.gt(0))?.account.code).toBe('1101.01');
    const debit = entry.lines.filter((line) => line.debitBase.gt(0)).reduce((sum, line) => sum + Number(line.debitBase), 0);
    const creditTotal = credit.reduce((sum, line) => sum + Number(line.creditBase), 0);
    expect(debit.toFixed(2)).toBe(creditTotal.toFixed(2));
  });

  it('rejects credit and partial payment for COD allocations', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const shipment = await createShipmentFixture(branch.id, customer.id, cashier.id, {
      paymentMode: 'COD',
      totalBaseNio: '200.00',
      codAmountNio: '150.00',
    });
    const paymentsBefore = await prisma.payment.count();
    const entriesBefore = await prisma.journalEntry.count();

    const withCredit = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: '350.00' }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '350.00' }],
        useCredit: true,
      });
    expect(withCredit.status).toBe(422);
    expect(withCredit.body.error).toBe('COD_CREDIT_NOT_ALLOWED');

    const partial = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [{ shipmentId: shipment.id, amountBaseNio: '100.00' }],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '100.00' }],
      });
    expect(partial.status).toBe(422);
    expect(partial.body.error).toBe('COD_FULL_PAYMENT_REQUIRED');

    const updated = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(updated.paidBaseNio.toFixed(2)).toBe('0.00');
    expect(updated.codCollectedNio.toFixed(2)).toBe('0.00');
    expect(await prisma.payment.count()).toBe(paymentsBefore);
    expect(await prisma.journalEntry.count()).toBe(entriesBefore);
  });

  it('keeps non-COD mixed payment behavior unchanged', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const sessionId = await openSession(auth, branch.id);
    const customer = await makeCustomer();
    const codShipment = await createShipmentFixture(branch.id, customer.id, cashier.id, {
      paymentMode: 'COD',
      totalBaseNio: '200.00',
      codAmountNio: '150.00',
    });
    const normalShipment = await createShipmentFixture(branch.id, customer.id, cashier.id, {
      paymentMode: 'FREIGHT_COLLECT',
      totalBaseNio: '100.00',
    });

    const response = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        cashSessionId: sessionId,
        customerId: customer.id,
        allocations: [
          { shipmentId: codShipment.id, amountBaseNio: '350.00' },
          { shipmentId: normalShipment.id, amountBaseNio: '100.00' },
        ],
        tenders: [{ method: 'CASH_NIO', currency: 'NIO', amountOrig: '450.00' }],
      });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    created.paymentIds.push(response.body.payment.id);

    const codUpdated = await prisma.shipment.findUniqueOrThrow({ where: { id: codShipment.id } });
    const normalUpdated = await prisma.shipment.findUniqueOrThrow({ where: { id: normalShipment.id } });
    expect(codUpdated.paidBaseNio.toFixed(2)).toBe('200.00');
    expect(codUpdated.codCollectedNio.toFixed(2)).toBe('150.00');
    expect(normalUpdated.paidBaseNio.toFixed(2)).toBe('100.00');

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'PAYMENT', sourceId: response.body.payment.id },
      include: { lines: { include: { account: true } } },
    });
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(credit.find((line) => line.account.code === '4101.02')?.creditBase.toFixed(2)).toBe('200.00');
    expect(credit.find((line) => line.account.code === '2103.01')?.creditBase.toFixed(2)).toBe('150.00');
    expect(credit.find((line) => line.account.code === '1103.01')?.creditBase.toFixed(2)).toBe('100.00');
    expect(entry.lines.find((line) => line.debitBase.gt(0))?.account.code).toBe('1101.01');
    const debit = entry.lines.filter((line) => line.debitBase.gt(0)).reduce((sum, line) => sum + Number(line.debitBase), 0);
    const creditTotal = credit.reduce((sum, line) => sum + Number(line.creditBase), 0);
    expect(debit.toFixed(2)).toBe(creditTotal.toFixed(2));
  });
});
