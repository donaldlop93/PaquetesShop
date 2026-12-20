import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { nicaraguaToday } from '../../src/utils/accounting-date';
import { closePool, pool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'delivery-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  employeeIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  zoneIds: [] as string[],
  runIds: [] as string[],
  receiptIds: [] as string[],
  sessionIds: [] as string[],
  journalIds: [] as string[],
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

async function makeUser(role: UserRole, withCourier = false) {
  const branch = await mainBranch();
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `dl_${tag}`,
      email: `dl_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario delivery ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch.id } });
  let employeeId: string | null = null;
  if (withCourier) {
    const employee = await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        branchId: branch.id,
        nationalId: `DL-${tag}`,
        hireDate: new Date('2026-01-01'),
        baseSalaryNio: '15000.00',
        isCourier: true,
        vehiclePlate: 'M-12345',
      },
    });
    employeeId = employee.id;
    created.employeeIds.push(employee.id);
  }
  return { user, employeeId, branchId: branch.id };
}

let testBranchId = '';

function tokenFor(user: { id: string; role: UserRole }, employeeId: string | null = null) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId: testBranchId, employeeId }, SECRET, '1h')}`;
}

async function makeCustomer() {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: { code: `CLI-DL-${tag}`, fullName: `Cliente delivery ${tag}`, phone: `5058${Math.floor(1000000 + Math.random() * 8999999)}`, address: 'Barrio El Centro' },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function makeShipment(branchId: string, userId: string, customerId: string, totalBaseNio: string) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-AIR-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '2.0000',
      description: 'Guía prueba delivery',
      currency: 'USD',
      exchangeRateUsed: '36.6243',
      totalBaseNio,
      paidBaseNio: '0.00',
      paymentMode: 'FREIGHT_COLLECT',
      status: 'EN_BODEGA_JINOTEGA',
      enteredJinotegaAt: new Date(),
      deliveryAddress: 'Barrio El Centro',
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

async function makeCodShipment(branchId: string, userId: string, customerId: string, totalBaseNio: string, codAmountNio: string) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-COD-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '2.0000',
      description: 'Guía COD delivery',
      currency: 'USD',
      exchangeRateUsed: '36.6243',
      totalBaseNio,
      paidBaseNio: '0.00',
      codAmountNio,
      codCollectedNio: '0.00',
      paymentMode: 'COD',
      status: 'EN_BODEGA_JINOTEGA',
      enteredJinotegaAt: new Date(),
      deliveryAddress: 'Barrio El Centro',
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

async function makeTaxableCodShipment(
  branchId: string,
  userId: string,
  customerId: string,
  opts: { totalBaseNio: string; codAmountNio: string; subtotalOriginal: string; taxOriginal: string },
) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-COD-${tag}`.toUpperCase().slice(0, 30),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '2.0000',
      description: 'Guía COD delivery gravada',
      currency: 'NIO',
      exchangeRateUsed: '1.0000',
      totalBaseNio: opts.totalBaseNio,
      paidBaseNio: '0.00',
      subtotalOriginal: opts.subtotalOriginal,
      taxOriginal: opts.taxOriginal,
      isTaxableSnapshot: true,
      codAmountNio: opts.codAmountNio,
      codCollectedNio: '0.00',
      paymentMode: 'COD',
      status: 'EN_BODEGA_JINOTEGA',
      enteredJinotegaAt: new Date(),
      deliveryAddress: 'Barrio El Centro',
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

async function ensureExchangeRate(officialRate: string) {
  const rateDate = new Date(`${nicaraguaToday()}T00:00:00.000Z`);
  const existing = await prisma.exchangeRate.findUnique({ where: { rateDate } });
  if (existing) {
    await prisma.exchangeRate.update({
      where: { rateDate },
      data: { officialRate, buyRate: officialRate, sellRate: officialRate },
    });
    return officialRate;
  }
  const row = await prisma.exchangeRate.create({
    data: { rateDate, officialRate, buyRate: officialRate, sellRate: officialRate, source: 'TEST', createdById: 'delivery-test-fixture' },
  });
  created.exchangeRateIds.push(row.id);
  return officialRate;
}

async function cleanup() {
  if (created.runIds.length) {
    await prisma.shipmentEvent.deleteMany({ where: { notes: { contains: 'delivery-test' } } });
  }
  if (created.receiptIds.length) {
    await prisma.deliveryReceiptShipment.deleteMany({ where: { deliveryReceiptId: { in: created.receiptIds } } });
    await prisma.deliveryStop.updateMany({ where: { deliveryReceiptId: { in: created.receiptIds } }, data: { deliveryReceiptId: null } });
    await prisma.deliveryReceipt.deleteMany({ where: { id: { in: created.receiptIds } } });
  }
  if (created.runIds.length) {
    await prisma.deliveryStop.deleteMany({ where: { deliveryRunId: { in: created.runIds } } });
    await prisma.deliveryRun.deleteMany({ where: { id: { in: created.runIds } } });
  }
  if (created.zoneIds.length) await prisma.deliveryZone.deleteMany({ where: { id: { in: created.zoneIds } } });
  if (created.shipmentIds.length) {
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
  }
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  if (created.sessionIds.length) {
    await prisma.cashOverage.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
    await prisma.employeeReceivable.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
    await prisma.cashRegisterSession.deleteMany({ where: { id: { in: created.sessionIds } } });
  }
  if (created.employeeIds.length) await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.journalIds.length) {
    const client = await pool.connect();
    try {
      await client.query("SET session_replication_role = 'replica'");
      await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = ANY($1)', [created.journalIds]);
      await client.query('DELETE FROM "JournalEntry" WHERE id = ANY($1)', [created.journalIds]);
    } finally {
      await client.query("SET session_replication_role = 'origin'").catch(() => undefined);
      client.release();
    }
  }
  if (created.exchangeRateIds.length) {
    await prisma.exchangeRate.deleteMany({ where: { id: { in: created.exchangeRateIds } } });
  }
  created.userIds = [];
  created.employeeIds = [];
  created.customerIds = [];
  created.shipmentIds = [];
  created.zoneIds = [];
  created.runIds = [];
  created.receiptIds = [];
  created.sessionIds = [];
  created.journalIds = [];
  created.exchangeRateIds = [];
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

async function adminAuth() {
  const admin = await makeUser('ADMIN');
  testBranchId = admin.branchId;
  return { token: tokenFor(admin.user), userId: admin.user.id, branchId: admin.branchId };
}

describe('delivery zones and motomandados', () => {
  it('manages delivery zones with RBAC and unique names per branch', async () => {
    const admin = await adminAuth();
    const cajero = await makeUser('CAJERO');
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '50.00' });
    expect(zoneRes.status).toBe(201);
    created.zoneIds.push(zoneRes.body.zone.id);
    expect(zoneRes.body.zone.feeNio).toBe('50.00');

    const duplicate = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: zoneRes.body.zone.name, feeNio: '60.00' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('DELIVERY_ZONE_CONFLICT');

    const forbidden = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', tokenFor(cajero.user))
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '40.00' });
    expect(forbidden.status).toBe(403);

    const list = await request(app)
      .get(`/api/v1/delivery-zones?branchId=${admin.branchId}`)
      .set('Authorization', tokenFor(cajero.user));
    expect(list.status).toBe(200);
    expect(list.body.zones.some((z: { id: string }) => z.id === zoneRes.body.zone.id)).toBe(true);
  });

  it('creates a route, completes a delivery with official receipt and is idempotent', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const customer = await makeCustomer();
    const shipment = await makeShipment(admin.branchId, admin.userId, customer.id, '200.00');
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneRes.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id, deliveryZoneId: zoneRes.body.zone.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);
    expect(createRes.body.run.runCode).toMatch(/^RUTA-\d{8}-\d{4}$/);
    expect(createRes.body.run.stops[0]).toMatchObject({ shipmentId: shipment.id, deliveryFeeNio: '45.00', outcome: 'PENDING' });
    const afterDispatch = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(afterDispatch.status).toBe('EN_RUTA_ENTREGA');
    expect(afterDispatch.deliveryZoneId).toBe(zoneRes.body.zone.id);

    const stopId = createRes.body.run.stops[0].id as string;
    const key = crypto.randomUUID();
    const body = {
      idempotencyKey: key,
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '245.00',
      receivedByName: 'María López',
      latitude: 13.091,
      longitude: -86.001,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
      clientRecordedAt: new Date().toISOString(),
      isOfflineSync: false,
    };
    const delivered = await request(app).patch(`/api/v1/delivery-stops/${stopId}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send(body);
    expect(delivered.status).toBe(200);
    expect(delivered.body.stop.outcome).toBe('DELIVERED');
    expect(delivered.body.stop.deliveryReceipt.receiptNumber).toMatch(/^REC-RUTA-\d{6}-\d{6}$/);
    created.receiptIds.push(delivered.body.stop.deliveryReceipt.id);
    const deliveredShipment = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(deliveredShipment.status).toBe('ENTREGADO');
    expect(deliveredShipment.deliveredByUserId).toBe(courier.user.id);
    expect(deliveredShipment.paidBaseNio.toFixed(2)).toBe('245.00');

    const replay = await request(app).patch(`/api/v1/delivery-stops/${stopId}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.stop.deliveryReceipt.receiptNumber).toBe(delivered.body.stop.deliveryReceipt.receiptNumber);
    expect(await prisma.deliveryReceipt.count({ where: { id: { in: created.receiptIds } } })).toBe(1);
  });

  it('handles failed attempts, offline restrictions and sync conflicts', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const customer = await makeCustomer();
    const a = await makeShipment(admin.branchId, admin.userId, customer.id, '100.00');
    const b = await makeShipment(admin.branchId, admin.userId, customer.id, '100.00');
    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: a.id }, { shipmentId: b.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);
    const stopA = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === a.id).id;
    const stopB = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === b.id).id;

    const forbidden = await request(app).patch(`/api/v1/delivery-stops/${stopA}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'TRANSFER_NIO',
      collectedTransferNio: '100.00',
      transferReference: 'REF-1',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
      isOfflineSync: true,
    });
    expect(forbidden.status).toBe(422);
    expect(forbidden.body.error).toBe('OFFLINE_METHOD_FORBIDDEN');

    const failed = await request(app).patch(`/api/v1/delivery-stops/${stopA}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'FAILED_ATTEMPT',
      failureReason: 'Cliente ausente',
      latitude: 13.09,
      longitude: -86.0,
    });
    expect(failed.status).toBe(200);
    const returned = await prisma.shipment.findUniqueOrThrow({ where: { id: a.id } });
    expect(returned.status).toBe('EN_BODEGA_JINOTEGA');
    expect(returned.deliveryAttemptCount).toBe(1);

    const duplicateOnline = await request(app).patch(`/api/v1/delivery-stops/${stopA}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '100.00',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
    });
    expect(duplicateOnline.status).toBe(409);
    expect(duplicateOnline.body.error).toBe('STOP_ALREADY_COMPLETED');
    const afterOnlineDuplicate = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopA } });
    expect(afterOnlineDuplicate.syncConflict).toBe(false);
    expect(afterOnlineDuplicate.syncError).toBeNull();

    const duplicateOffline = await request(app).patch(`/api/v1/delivery-stops/${stopA}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '100.00',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
      isOfflineSync: true,
    });
    expect(duplicateOffline.status).toBe(409);
    expect(duplicateOffline.body.error).toBe('SYNC_CONFLICT');
    const conflictOriginal = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopA } });
    expect(conflictOriginal.syncConflict).toBe(true);
    expect(conflictOriginal.syncError).toBe('SYNC_CONFLICT');
    expect(conflictOriginal.failureReason).toBe('Cliente ausente');

    await prisma.shipment.update({ where: { id: b.id }, data: { status: 'ANULADO' } });
    const conflict = await request(app).patch(`/api/v1/delivery-stops/${stopB}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '100.00',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
      isOfflineSync: true,
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('SYNC_CONFLICT');
    const conflictStop = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopB } });
    expect(conflictStop.syncConflict).toBe(true);
  });

  it('settles route to an open cash session and cash close includes route cash', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const cashier = await makeUser('CAJERO');
    const customer = await makeCustomer();
    const shipment = await makeShipment(admin.branchId, admin.userId, customer.id, '200.00');
    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id }] });
    created.runIds.push(createRes.body.run.id);
    const runId = createRes.body.run.id as string;
    const stopId = createRes.body.run.stops[0].id as string;
    const delivered = await request(app).patch(`/api/v1/delivery-stops/${stopId}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '200.00',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
    });
    expect(delivered.status).toBe(200);
    created.receiptIds.push(delivered.body.stop.deliveryReceipt.id);

    const cashierAuth = tokenFor(cashier.user);
    const open = await request(app).post('/api/v1/cash-sessions/open').set('Authorization', cashierAuth).send({ branchId: admin.branchId, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    const sessionId = open.body.session.id as string;
    created.sessionIds.push(sessionId);

    const settle = await request(app).post(`/api/v1/delivery-runs/${runId}/settle`).set('Authorization', cashierAuth).send({ cashSessionId: sessionId, courierFeeNio: '25.00' });
    expect(settle.status).toBe(200);
    expect(settle.body.run.status).toBe('SETTLED');
    expect(settle.body.journalEntryId).toBeTruthy();
    created.journalIds.push(settle.body.journalEntryId);
    expect(Number(settle.body.run.expectedCashNio)).toBe(200);

    const settleAgain = await request(app).post(`/api/v1/delivery-runs/${runId}/settle`).set('Authorization', cashierAuth).send({ cashSessionId: sessionId, courierFeeNio: '25.00' });
    expect(settleAgain.status).toBe(200);
    expect(settleAgain.body.run.status).toBe('SETTLED');

    const duplicateOnSettled = await request(app).patch(`/api/v1/delivery-stops/${stopId}/complete`).set('Authorization', tokenFor(courier.user, courier.employeeId)).send({
      idempotencyKey: crypto.randomUUID(),
      outcome: 'DELIVERED',
      collectionMethod: 'CASH_NIO',
      collectedNio: '200.00',
      receivedByName: 'Receptor',
      latitude: 13.09,
      longitude: -86.0,
      proofPhotoUrl: '/api/v1/uploads/pod.jpg',
      isOfflineSync: true,
    });
    expect(duplicateOnSettled.status).toBe(409);
    expect(duplicateOnSettled.body.error).toBe('DELIVERY_RUN_SETTLED');
    const settledStop = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopId } });
    expect(settledStop.syncConflict).toBe(false);

    const close = await request(app).post(`/api/v1/cash-sessions/${sessionId}/close`).set('Authorization', cashierAuth).send({ countedCashNio: '275.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('275.00');
    expect(close.body.session.varianceNio).toBe('0.00');
  });

  it('records COD delivery splitting freight and COD accumulators', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const customer = await makeCustomer();
    const shipment = await makeCodShipment(admin.branchId, admin.userId, customer.id, '200.00', '150.00');
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneRes.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id, deliveryZoneId: zoneRes.body.zone.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);

    const stopId = createRes.body.run.stops[0].id as string;
    const delivered = await request(app)
      .patch(`/api/v1/delivery-stops/${stopId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'CASH_NIO',
        collectedNio: '395.00',
        receivedByName: 'María López',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(delivered.status).toBe(200);
    created.receiptIds.push(delivered.body.stop.deliveryReceipt.id);

    const stop = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopId } });
    expect(stop.codCollectedNio.toFixed(2)).toBe('150.00');

    const deliveredShipment = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(deliveredShipment.status).toBe('ENTREGADO');
    expect(deliveredShipment.paidBaseNio.toFixed(2)).toBe('200.00');
    expect(deliveredShipment.codCollectedNio.toFixed(2)).toBe('150.00');

    const receipt = await prisma.deliveryReceipt.findUniqueOrThrow({ where: { id: delivered.body.stop.deliveryReceipt.id } });
    const snapshot = receipt.snapshot as Record<string, unknown>;
    expect(snapshot.codAmountNio).toBe('150.00');
    expect(snapshot.codCollectedNio).toBe('150.00');
  });

  it('rejects COD delivery with wrong collected amount', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const customer = await makeCustomer();
    const shipment = await makeCodShipment(admin.branchId, admin.userId, customer.id, '200.00', '150.00');
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneRes.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id, deliveryZoneId: zoneRes.body.zone.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);

    const stopId = createRes.body.run.stops[0].id as string;
    const rejected = await request(app)
      .patch(`/api/v1/delivery-stops/${stopId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'CASH_NIO',
        collectedNio: '350.00',
        receivedByName: 'María López',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toBe('COD_COLLECTION_MISMATCH');

    const stop = await prisma.deliveryStop.findUniqueOrThrow({ where: { id: stopId } });
    expect(stop.outcome).toBe('PENDING');
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(after.status).toBe('EN_RUTA_ENTREGA');
  });

  it('rejects PREPAID_OR_CREDIT for COD deliveries', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const customer = await makeCustomer();
    const shipment = await makeCodShipment(admin.branchId, admin.userId, customer.id, '200.00', '150.00');
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneRes.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id, deliveryZoneId: zoneRes.body.zone.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);

    const stopId = createRes.body.run.stops[0].id as string;
    const rejected = await request(app)
      .patch(`/api/v1/delivery-stops/${stopId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'PREPAID_OR_CREDIT',
        receivedByName: 'María López',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toBe('COD_COLLECTION_MISMATCH');
  });

  it('settles COD route collections into freight tax commission liability and fee', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const cashier = await makeUser('CAJERO');
    const customer = await makeCustomer();
    const shipment = await makeTaxableCodShipment(admin.branchId, admin.userId, customer.id, {
      totalBaseNio: '230.00',
      codAmountNio: '100.00',
      subtotalOriginal: '200.00',
      taxOriginal: '30.00',
    });
    const zoneRes = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneRes.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: shipment.id, deliveryZoneId: zoneRes.body.zone.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);
    const runId = createRes.body.run.id as string;
    const stopId = createRes.body.run.stops[0].id as string;

    const delivered = await request(app)
      .patch(`/api/v1/delivery-stops/${stopId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'CASH_NIO',
        collectedNio: '375.00',
        receivedByName: 'María López',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(delivered.status).toBe(200);
    created.receiptIds.push(delivered.body.stop.deliveryReceipt.id);

    const cashierAuth = tokenFor(cashier.user);
    const open = await request(app).post('/api/v1/cash-sessions/open').set('Authorization', cashierAuth).send({ branchId: admin.branchId, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    const sessionId = open.body.session.id as string;
    created.sessionIds.push(sessionId);

    const settle = await request(app).post(`/api/v1/delivery-runs/${runId}/settle`).set('Authorization', cashierAuth).send({ cashSessionId: sessionId });
    expect(settle.status, JSON.stringify(settle.body)).toBe(200);
    expect(settle.body.run.expectedCashNio).toBe('375.00');
    created.journalIds.push(settle.body.journalEntryId);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'COURIER_SETTLEMENT', sourceId: runId },
      include: { lines: { include: { account: true } } },
    });
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe('375.00');
    expect(credit.find((line) => line.account.code === '4101.02')?.creditBase.toFixed(2)).toBe('200.00');
    expect(credit.find((line) => line.account.code === '2102.01')?.creditBase.toFixed(2)).toBe('30.00');
    expect(credit.find((line) => line.account.code === '2103.01')?.creditBase.toFixed(2)).toBe('100.00');
    expect(credit.find((line) => line.account.code === '4101.01')?.creditBase.toFixed(2)).toBe('45.00');
    expect(entry.lines.some((line) => line.account.code === '1103.01')).toBe(false);
    const totalDebit = debit.reduce((sum, line) => sum + Number(line.debitBase), 0);
    const totalCredit = credit.reduce((sum, line) => sum + Number(line.creditBase), 0);
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));
  });

  it('keeps non-COD route settlement journal unchanged when mixed with COD', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const cashier = await makeUser('CAJERO');
    const customer = await makeCustomer();
    const normal = await makeShipment(admin.branchId, admin.userId, customer.id, '100.00');
    const cod = await makeTaxableCodShipment(admin.branchId, admin.userId, customer.id, {
      totalBaseNio: '230.00',
      codAmountNio: '100.00',
      subtotalOriginal: '200.00',
      taxOriginal: '30.00',
    });
    const zoneNormal = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '20.00' });
    created.zoneIds.push(zoneNormal.body.zone.id);
    const zoneCod = await request(app)
      .post('/api/v1/delivery-zones')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, name: `Zona ${suffix()}`, feeNio: '45.00' });
    created.zoneIds.push(zoneCod.body.zone.id);

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({
        branchId: admin.branchId,
        courierId: courier.employeeId,
        stops: [
          { shipmentId: normal.id, deliveryZoneId: zoneNormal.body.zone.id },
          { shipmentId: cod.id, deliveryZoneId: zoneCod.body.zone.id },
        ],
      });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);
    const runId = createRes.body.run.id as string;
    const normalStop = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === normal.id).id;
    const codStop = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === cod.id).id;

    const deliverNormal = await request(app)
      .patch(`/api/v1/delivery-stops/${normalStop}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'CASH_NIO',
        collectedNio: '120.00',
        receivedByName: 'Receptor Normal',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(deliverNormal.status).toBe(200);
    created.receiptIds.push(deliverNormal.body.stop.deliveryReceipt.id);

    const deliverCod = await request(app)
      .patch(`/api/v1/delivery-stops/${codStop}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({
        idempotencyKey: crypto.randomUUID(),
        outcome: 'DELIVERED',
        collectionMethod: 'CASH_NIO',
        collectedNio: '375.00',
        receivedByName: 'Receptor COD',
        latitude: 13.091,
        longitude: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod.jpg',
        clientRecordedAt: new Date().toISOString(),
        isOfflineSync: false,
      });
    expect(deliverCod.status).toBe(200);
    created.receiptIds.push(deliverCod.body.stop.deliveryReceipt.id);

    const cashierAuth = tokenFor(cashier.user);
    const open = await request(app).post('/api/v1/cash-sessions/open').set('Authorization', cashierAuth).send({ branchId: admin.branchId, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    const sessionId = open.body.session.id as string;
    created.sessionIds.push(sessionId);

    const settle = await request(app).post(`/api/v1/delivery-runs/${runId}/settle`).set('Authorization', cashierAuth).send({ cashSessionId: sessionId });
    expect(settle.status, JSON.stringify(settle.body)).toBe(200);
    created.journalIds.push(settle.body.journalEntryId);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'COURIER_SETTLEMENT', sourceId: runId },
      include: { lines: { include: { account: true } } },
    });
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe('495.00');
    expect(credit.find((line) => line.account.code === '1103.01')?.creditBase.toFixed(2)).toBe('120.00');
    expect(debit.find((line) => line.account.code === '1103.01')?.debitBase.toFixed(2)).toBe('20.00');
    expect(credit.find((line) => line.account.code === '2103.01')?.creditBase.toFixed(2)).toBe('100.00');
    expect(credit.find((line) => line.account.code === '4101.02')?.creditBase.toFixed(2)).toBe('200.00');
    expect(credit.find((line) => line.account.code === '2102.01')?.creditBase.toFixed(2)).toBe('30.00');
    expect(credit.find((line) => line.account.code === '4101.01')?.creditBase.toFixed(2)).toBe('65.00');
    const totalDebit = debit.reduce((sum, line) => sum + Number(line.debitBase), 0);
    const totalCredit = credit.reduce((sum, line) => sum + Number(line.creditBase), 0);
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));
  });

  it('settles non-COD USD multi-stop route with global rounding and no rounding adjustment line', async () => {
    const admin = await adminAuth();
    const courier = await makeUser('REPARTIDOR', true);
    const cashier = await makeUser('CAJERO');
    const customer = await makeCustomer();
    await ensureExchangeRate('36.6240');
    const a = await makeShipment(admin.branchId, admin.userId, customer.id, '0.01');
    const b = await makeShipment(admin.branchId, admin.userId, customer.id, '0.01');

    const createRes = await request(app)
      .post('/api/v1/delivery-runs')
      .set('Authorization', admin.token)
      .send({ branchId: admin.branchId, courierId: courier.employeeId, stops: [{ shipmentId: a.id }, { shipmentId: b.id }] });
    expect(createRes.status).toBe(201);
    created.runIds.push(createRes.body.run.id);
    const runId = createRes.body.run.id as string;
    const stopA = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === a.id).id;
    const stopB = createRes.body.run.stops.find((s: { shipmentId: string }) => s.shipmentId === b.id).id;

    for (const stopId of [stopA, stopB]) {
      const delivered = await request(app)
        .patch(`/api/v1/delivery-stops/${stopId}/complete`)
        .set('Authorization', tokenFor(courier.user, courier.employeeId))
        .send({
          idempotencyKey: crypto.randomUUID(),
          outcome: 'DELIVERED',
          collectionMethod: 'CASH_USD',
          collectedUsd: '0.01',
          receivedByName: 'Receptor USD',
          latitude: 13.091,
          longitude: -86.001,
          proofPhotoUrl: '/api/v1/uploads/pod.jpg',
          clientRecordedAt: new Date().toISOString(),
          isOfflineSync: false,
        });
      expect(delivered.status).toBe(200);
      created.receiptIds.push(delivered.body.stop.deliveryReceipt.id);
    }

    const cashierAuth = tokenFor(cashier.user);
    const open = await request(app).post('/api/v1/cash-sessions/open').set('Authorization', cashierAuth).send({ branchId: admin.branchId, openingCashNio: '100.00', openingCashUsd: '0.00' });
    expect(open.status).toBe(201);
    const sessionId = open.body.session.id as string;
    created.sessionIds.push(sessionId);

    const settle = await request(app).post(`/api/v1/delivery-runs/${runId}/settle`).set('Authorization', cashierAuth).send({ cashSessionId: sessionId });
    expect(settle.status, JSON.stringify(settle.body)).toBe(200);
    created.journalIds.push(settle.body.journalEntryId);

    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceModule: 'COURIER_SETTLEMENT', sourceId: runId },
      include: { lines: { include: { account: true } } },
    });
    expect(entry.lines.some((line) => line.account.code === '5301.02')).toBe(false);
    const debit = entry.lines.filter((line) => line.debitBase.gt(0));
    const credit = entry.lines.filter((line) => line.creditBase.gt(0));
    expect(debit.find((line) => line.account.code === '1101.02')?.debitBase.toFixed(2)).toBe('0.73');
    expect(credit.find((line) => line.account.code === '1103.01')?.creditBase.toFixed(2)).toBe('0.73');
    const totalDebit = debit.reduce((sum, line) => sum + Number(line.debitBase), 0);
    const totalCredit = credit.reduce((sum, line) => sum + Number(line.creditBase), 0);
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));
  });
});
