import crypto from 'node:crypto';
import request from 'supertest';
import { PrismaClient, type ShipmentStatus, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { toDecimal } from '../../src/utils/decimal';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'cod-settlement-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  sessionIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `COD5_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal COD5 ${tag}`,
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
      username: `cod5_${tag}`,
      email: `cod5_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario COD5 ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  return user;
}

async function makeCustomer() {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `CLI5-${tag}`.toUpperCase().slice(0, 20),
      fullName: `Cliente COD5 ${tag}`,
      phone: `5058${Math.floor(Math.random() * 10000000).toString().padStart(7, '0')}`,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeCodShipment(
  branchId: string,
  customerId: string,
  userId: string,
  opts: {
    paymentMode?: 'COD' | 'FREIGHT_COLLECT';
    status?: ShipmentStatus;
    totalBaseNio?: string;
    paidBaseNio?: string;
    codAmountNio?: string;
    codCollectedNio?: string;
  } = {},
) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-T5-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '1.0000',
      description: 'Guía prueba COD T5',
      currency: 'NIO',
      exchangeRateUsed: '1.0000',
      subtotalOriginal: opts.totalBaseNio ?? '200.00',
      taxOriginal: '0.00',
      totalOriginal: opts.totalBaseNio ?? '200.00',
      totalBaseNio: opts.totalBaseNio ?? '200.00',
      paidBaseNio: opts.paidBaseNio ?? '200.00',
      codAmountNio: opts.codAmountNio ?? '150.00',
      codCollectedNio: opts.codCollectedNio ?? '150.00',
      paymentMode: opts.paymentMode ?? 'COD',
      status: opts.status ?? 'ENTREGADO',
      deliveredAt: new Date('2026-12-18T00:00:00.000Z'),
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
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

async function closeSession(auth: string, sessionId: string) {
  const response = await request(app)
    .post(`/api/v1/cash-sessions/${sessionId}/close`)
    .set('Authorization', auth)
    .send({ countedCashNio: '100.00', countedCashUsd: '0.00' });
  expect(response.status).toBe(200);
}

async function cleanup() {
  const shipmentIds = [...created.shipmentIds];
  const sessionIds = [...created.sessionIds];
  const settlements = shipmentIds.length
    ? await prisma.codSettlement.findMany({
        where: { shipmentId: { in: shipmentIds } },
        select: { id: true },
      })
    : [];
  const settlementIds = settlements.map((s) => s.id);
  const sourceIds = [...settlementIds, ...sessionIds];
  const entries = sourceIds.length
    ? await prisma.journalEntry.findMany({
        where: { sourceId: { in: sourceIds } },
        select: { id: true },
      })
    : [];
  const entryIds = entries.map((e) => e.id);
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (settlementIds.length) {
      await tx.codSettlement.deleteMany({ where: { id: { in: settlementIds } } });
    }
    if (entryIds.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entryIds } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entryIds } } });
    }
    if (sessionIds.length) {
      await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
      await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: sessionIds } } });
      await tx.cashRegisterSession.deleteMany({ where: { id: { in: sessionIds } } });
    }
    if (shipmentIds.length) {
      await tx.customerLedgerEntry.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await tx.paymentAllocation.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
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
  created.sessionIds = [];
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

describe('cod settlement routes', () => {
  it('settles COD by bank with commission and balanced journal', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const customer = await makeCustomer();
    const auth = tokenFor(contador, branch.id);
    const shipment = await makeCodShipment(branch.id, customer.id, contador.id);

    const res = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', auth)
      .send({ shipmentId: shipment.id, commissionNio: '10.00', paymentAcctCode: '1102.01' });

    expect(res.status).toBe(201);
    expect(res.body.replayed).toBe(false);
    const s = res.body.settlement;
    expect(s).toMatchObject({
      shipmentId: shipment.id,
      trackingCode: shipment.trackingCode,
      customerId: customer.id,
      customerName: customer.fullName,
      branchId: branch.id,
      grossCodNio: '150.00',
      commissionNio: '10.00',
      netPayableNio: '140.00',
      paymentAcctCode: '1102.01',
      cashSessionId: null,
      settledById: contador.id,
    });
    expect(typeof s.id).toBe('string');
    expect(typeof s.journalEntryId).toBe('string');
    expect(typeof s.settledAt).toBe('string');

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: s.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.sourceModule).toBe('COD_SETTLEMENT');
    expect(entry.lines.find((l) => l.account.code === '2103.01')?.debitBase.toFixed(2)).toBe('150.00');
    expect(entry.lines.find((l) => l.account.code === '4101.03')?.creditBase.toFixed(2)).toBe('10.00');
    expect(entry.lines.find((l) => l.account.code === '1102.01')?.creditBase.toFixed(2)).toBe('140.00');
    const totalDebit = entry.lines.reduce((sum, l) => sum.plus(l.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry.lines.reduce((sum, l) => sum.plus(l.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: s.id, action: 'COD_SETTLEMENT_CREATED' },
    });
    expect(audit).not.toBeNull();
  });

  it('settles COD in cash with an open cash session of the same branch', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const customer = await makeCustomer();
    const auth = tokenFor(cashier, branch.id);
    const shipment = await makeCodShipment(branch.id, customer.id, cashier.id);
    const session = await openSession(auth, branch.id, '100.00', '0.00');

    const res = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', auth)
      .send({ shipmentId: shipment.id, commissionNio: '10.00', paymentAcctCode: '1101.01', cashSessionId: session.id });

    expect(res.status).toBe(201);
    const s = res.body.settlement;
    expect(s.paymentAcctCode).toBe('1101.01');
    expect(s.cashSessionId).toBe(session.id);
    expect(s.netPayableNio).toBe('140.00');

    const entry = await prisma.journalEntry.findUniqueOrThrow({
      where: { id: s.journalEntryId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.lines.find((l) => l.account.code === '1101.01')?.creditBase.toFixed(2)).toBe('140.00');
  });

  it('rejects cash settlement without valid open session', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const admin = await makeUser('ADMIN', [branchA.id, branchB.id]);
    const cashierA = await makeUser('CAJERO', [branchA.id]);
    const contadorA = await makeUser('CONTADOR', [branchA.id]);
    const customer = await makeCustomer();
    const adminAuth = tokenFor(admin, branchA.id);
    const shipmentA = await makeCodShipment(branchA.id, customer.id, admin.id);

    const post = (auth: string, shipmentId: string, body: Record<string, unknown>) =>
      request(app).post('/api/v1/cod-settlements').set('Authorization', auth).send(body);

    const noSession = await post(adminAuth, shipmentA.id, {
      shipmentId: shipmentA.id,
      paymentAcctCode: '1101.01',
    });
    expect(noSession.status).toBe(422);
    expect(noSession.body.error).toBe('CASH_SESSION_REQUIRED');

    const sessionA = await openSession(tokenFor(cashierA, branchA.id), branchA.id, '100.00', '0.00');
    await closeSession(tokenFor(cashierA, branchA.id), sessionA.id);
    const closed = await post(adminAuth, shipmentA.id, {
      shipmentId: shipmentA.id,
      paymentAcctCode: '1101.01',
      cashSessionId: sessionA.id,
    });
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe('CASH_SESSION_CLOSED');

    const sessionB = await openSession(tokenFor(admin, branchB.id), branchB.id, '100.00', '0.00');
    const mismatch = await post(adminAuth, shipmentA.id, {
      shipmentId: shipmentA.id,
      paymentAcctCode: '1101.01',
      cashSessionId: sessionB.id,
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error).toBe('CASH_SESSION_BRANCH_MISMATCH');

    const sessionA2 = await openSession(tokenFor(cashierA, branchA.id), branchA.id, '100.00', '0.00');
    const foreignOwner = await post(tokenFor(contadorA, branchA.id), shipmentA.id, {
      shipmentId: shipmentA.id,
      paymentAcctCode: '1101.01',
      cashSessionId: sessionA2.id,
    });
    expect(foreignOwner.status).toBe(403);
    expect(foreignOwner.body.error).toBe('CASH_SESSION_FORBIDDEN');

    const notApplicable = await post(adminAuth, shipmentA.id, {
      shipmentId: shipmentA.id,
      paymentAcctCode: '1102.01',
      cashSessionId: sessionA2.id,
    });
    expect(notApplicable.status).toBe(422);
    expect(notApplicable.body.error).toBe('CASH_SESSION_NOT_APPLICABLE');
  });

  it('enforces roles and cash-only for CAJERO', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const cashier = await makeUser('CAJERO', [branch.id]);
    const repartidor = await makeUser('REPARTIDOR', [branch.id]);
    const customer = await makeCustomer();
    const shipment = await makeCodShipment(branch.id, customer.id, admin.id);

    const bank = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', tokenFor(cashier, branch.id))
      .send({ shipmentId: shipment.id, paymentAcctCode: '1102.01' });
    expect(bank.status).toBe(403);
    expect(bank.body.error).toBe('CAJERO_CASH_ONLY');

    const session = await openSession(tokenFor(cashier, branch.id), branch.id, '100.00', '0.00');
    const ok = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', tokenFor(cashier, branch.id))
      .send({ shipmentId: shipment.id, paymentAcctCode: '1101.01', cashSessionId: session.id });
    expect(ok.status).toBe(201);

    const forbidden = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', tokenFor(repartidor, branch.id))
      .send({ shipmentId: shipment.id, paymentAcctCode: '1102.01' });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('FORBIDDEN');
  });

  it('validates COD state, commission and duplicates', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const customer = await makeCustomer();
    const auth = tokenFor(contador, branch.id);
    const post = (shipmentId: string, body: Record<string, unknown>) =>
      request(app).post('/api/v1/cod-settlements').set('Authorization', auth).send(body);

    const over = await makeCodShipment(branch.id, customer.id, contador.id, {
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    const overRes = await post(over.id, {
      shipmentId: over.id,
      commissionNio: '200.00',
      paymentAcctCode: '1102.01',
    });
    expect(overRes.status).toBe(422);
    expect(overRes.body.error).toBe('INVALID_COD_COMMISSION');

    const nonCod = await makeCodShipment(branch.id, customer.id, contador.id, {
      paymentMode: 'FREIGHT_COLLECT',
      codAmountNio: '0.00',
      codCollectedNio: '0.00',
    });
    const nonCodRes = await post(nonCod.id, { shipmentId: nonCod.id, paymentAcctCode: '1102.01' });
    expect(nonCodRes.status).toBe(422);
    expect(nonCodRes.body.error).toBe('COD_NOT_APPLICABLE');

    const notDelivered = await makeCodShipment(branch.id, customer.id, contador.id, {
      status: 'EN_RUTA_ENTREGA',
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    const ndRes = await post(notDelivered.id, { shipmentId: notDelivered.id, paymentAcctCode: '1102.01' });
    expect(ndRes.status).toBe(422);
    expect(ndRes.body.error).toBe('COD_NOT_DELIVERED');

    const notCollected = await makeCodShipment(branch.id, customer.id, contador.id, {
      codAmountNio: '150.00',
      codCollectedNio: '100.00',
    });
    const ncRes = await post(notCollected.id, { shipmentId: notCollected.id, paymentAcctCode: '1102.01' });
    expect(ncRes.status).toBe(422);
    expect(ncRes.body.error).toBe('COD_NOT_COLLECTED');

    const duplicate = await makeCodShipment(branch.id, customer.id, contador.id, {
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    const first = await post(duplicate.id, {
      shipmentId: duplicate.id,
      commissionNio: '10.00',
      paymentAcctCode: '1102.01',
    });
    expect(first.status).toBe(201);
    const second = await post(duplicate.id, { shipmentId: duplicate.id, paymentAcctCode: '1102.01' });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('COD_ALREADY_SETTLED');
    expect(await prisma.codSettlement.count({ where: { shipmentId: duplicate.id } })).toBe(1);
    expect(
      await prisma.journalEntry.count({ where: { sourceId: first.body.settlement.id } }),
    ).toBe(1);
  });

  it('settles a shipment once under concurrency', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id]);
    const customer = await makeCustomer();
    const auth = tokenFor(contador, branch.id);
    const shipment = await makeCodShipment(branch.id, customer.id, contador.id);

    const body = { shipmentId: shipment.id, commissionNio: '10.00', paymentAcctCode: '1102.01' };
    const [a, b] = await Promise.all([
      request(app).post('/api/v1/cod-settlements').set('Authorization', auth).send(body),
      request(app).post('/api/v1/cod-settlements').set('Authorization', auth).send(body),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await prisma.codSettlement.count({ where: { shipmentId: shipment.id } })).toBe(1);
  });

  it('lists pending and settled COD with branch access filtering', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const admin = await makeUser('ADMIN', [branchA.id, branchB.id]);
    const contadorB = await makeUser('CONTADOR', [branchB.id]);
    const customer = await makeCustomer();
    const adminAuth = tokenFor(admin, branchA.id);

    const pendingA = await makeCodShipment(branchA.id, customer.id, admin.id, {
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    await makeCodShipment(branchA.id, customer.id, admin.id, {
      paymentMode: 'FREIGHT_COLLECT',
      codAmountNio: '0.00',
      codCollectedNio: '0.00',
    });
    await makeCodShipment(branchA.id, customer.id, admin.id, {
      status: 'EN_RUTA_ENTREGA',
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    await makeCodShipment(branchA.id, customer.id, admin.id, {
      codAmountNio: '150.00',
      codCollectedNio: '50.00',
    });

    const settledShipment = await makeCodShipment(branchA.id, customer.id, admin.id, {
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    const settleRes = await request(app)
      .post('/api/v1/cod-settlements')
      .set('Authorization', adminAuth)
      .send({ shipmentId: settledShipment.id, commissionNio: '10.00', paymentAcctCode: '1102.01' });
    expect(settleRes.status).toBe(201);

    const pending = await request(app)
      .get(`/api/v1/cod-settlements/pending?branchId=${branchA.id}`)
      .set('Authorization', adminAuth);
    expect(pending.status).toBe(200);
    expect(pending.body.pending).toHaveLength(1);
    expect(pending.body.pending[0]).toMatchObject({
      shipmentId: pendingA.id,
      trackingCode: pendingA.trackingCode,
      customerId: customer.id,
      customerName: customer.fullName,
      branchId: branchA.id,
      totalBaseNio: '200.00',
      paidBaseNio: '200.00',
      codAmountNio: '150.00',
      codCollectedNio: '150.00',
    });
    expect(typeof pending.body.pending[0].deliveredAt).toBe('string');

    const listA = await request(app)
      .get(`/api/v1/cod-settlements?branchId=${branchA.id}`)
      .set('Authorization', adminAuth);
    expect(listA.status).toBe(200);
    expect(listA.body.settlements).toHaveLength(1);
    expect(listA.body.settlements[0].shipmentId).toBe(settledShipment.id);

    const listCust = await request(app)
      .get(`/api/v1/cod-settlements?customerId=${customer.id}`)
      .set('Authorization', adminAuth);
    expect(listCust.status).toBe(200);
    expect(listCust.body.settlements).toHaveLength(1);

    const contadorBAuth = tokenFor(contadorB, branchB.id);
    const forbidden = await request(app)
      .get(`/api/v1/cod-settlements?branchId=${branchA.id}`)
      .set('Authorization', contadorBAuth);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('BRANCH_FORBIDDEN');

    const ownB = await request(app)
      .get('/api/v1/cod-settlements')
      .set('Authorization', contadorBAuth);
    expect(ownB.status).toBe(200);
    expect(ownB.body.settlements).toEqual([]);
  });
});
