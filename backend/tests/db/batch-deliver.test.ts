import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'batch-deliver-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  receiptIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}
async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: { code: `BD${tag}`.slice(0, 12).toUpperCase(), name: `Sucursal lote ${tag}`, address: 'Direccion', phone: '555-0404', latitude: '13.0911', longitude: '-86.0022' },
  });
  created.branchIds.push(branch.id);
  return branch;
}
async function makeUser(role: UserRole, branchIds: string[]) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: { username: `bd_${tag}`, email: `bd_${tag}@example.test`, passwordHash: 'not-used', fullName: 'Usuario lote', role },
  });
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return user;
}
function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}
async function makeCustomer(optIn = false) {
  const tag = suffix();
  const customer = await prisma.customer.create({
    data: {
      code: `BDC-${tag}`.slice(0, 20),
      fullName: 'Cliente lote',
      phone: `5058${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`,
      whatsappOptIn: optIn,
      whatsappOptInAt: optIn ? new Date() : null,
      optInSource: optIn ? 'MOSTRADOR' : null,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}
async function makeShipment(branchId: string, customerId: string, userId: string, status: 'EN_BODEGA_JINOTEGA' | 'REGISTRADO' = 'EN_BODEGA_JINOTEGA') {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-AIR-BD-${tag}`.toUpperCase(),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '2.0000',
      description: 'Paquete lote',
      exchangeRateUsed: '36.6243',
      totalBaseNio: '100.00',
      paidBaseNio: '100.00',
      status,
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

async function makeCodShipment(
  branchId: string,
  customerId: string,
  userId: string,
  opts: { totalBaseNio: string; paidBaseNio: string; codAmountNio: string; codCollectedNio: string },
) {
  const tag = suffix();
  const shipment = await prisma.shipment.create({
    data: {
      idempotencyKey: crypto.randomUUID(),
      trackingCode: `PJ-COD-BD-${tag}`.toUpperCase(),
      branchId,
      customerId,
      modality: 'AIR',
      declaredWeightLb: '2.0000',
      description: 'Paquete lote COD',
      exchangeRateUsed: '1.0000',
      currency: 'NIO',
      totalBaseNio: opts.totalBaseNio,
      paidBaseNio: opts.paidBaseNio,
      codAmountNio: opts.codAmountNio,
      codCollectedNio: opts.codCollectedNio,
      paymentMode: 'COD',
      status: 'EN_BODEGA_JINOTEGA',
      createdById: userId,
    },
  });
  created.shipmentIds.push(shipment.id);
  return shipment;
}

afterEach(async () => {
  if (created.receiptIds.length) {
    await prisma.deliveryReceiptShipment.deleteMany({ where: { deliveryReceiptId: { in: created.receiptIds } } });
    await prisma.deliveryReceipt.deleteMany({ where: { id: { in: created.receiptIds } } });
  }
  if (created.customerIds.length) await prisma.notificationOutbox.deleteMany({ where: { customerId: { in: created.customerIds } } });
  if (created.shipmentIds.length) {
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
  }
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.branchIds = [];
  created.userIds = [];
  created.customerIds = [];
  created.shipmentIds = [];
  created.receiptIds = [];
});
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('batch counter delivery', () => {
  it('delivers several shipments of one customer with one REC-LOTE receipt and idempotent replay', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const customer = await makeCustomer(true);
    const s1 = await makeShipment(branch.id, customer.id, cashier.id);
    const s2 = await makeShipment(branch.id, customer.id, cashier.id);
    const auth = tokenFor(cashier, branch.id);
    const body = {
      idempotencyKey: crypto.randomUUID(),
      customerId: customer.id,
      branchId: branch.id,
      shipmentIds: [s1.id, s2.id],
      receivedByName: 'Receptor Único',
      receivedByDocument: '001-010190-0001A',
    };
    const first = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send(body);
    expect(first.status).toBe(201);
    expect(first.body.replayed).toBe(false);
    expect(first.body.receipt.receiptNumber).toMatch(/^REC-LOTE-\d{6}-\d{6}$/);
    expect(first.body.receipt.shipments).toHaveLength(2);
    created.receiptIds.push(first.body.receipt.id);

    const updated = await prisma.shipment.findMany({ where: { id: { in: [s1.id, s2.id] } } });
    expect(updated.every((item) => item.status === 'ENTREGADO')).toBe(true);
    expect(updated.every((item) => item.deliveryChannel === 'EN_CAJA_MOSTRADOR')).toBe(true);
    expect(updated.every((item) => item.receivedByName === 'Receptor Único')).toBe(true);

    const replay = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.receipt.receiptNumber).toBe(first.body.receipt.receiptNumber);

    const outbox = await prisma.notificationOutbox.findMany({ where: { customerId: customer.id, milestone: 'ENTREGADO' } });
    expect(outbox).toHaveLength(1);
    const payload = outbox[0].payloadJson as { shipmentIds: string[] };
    expect(payload.shipmentIds.sort()).toEqual([s1.id, s2.id].sort());
  });

  it('rejects mixed customers and non-ready shipments', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const s1 = await makeShipment(branch.id, customer.id, admin.id);
    const s2 = await makeShipment(branch.id, other.id, admin.id);
    const auth = tokenFor(admin, branch.id);
    const mixed = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send({
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, branchId: branch.id, shipmentIds: [s1.id, s2.id], receivedByName: 'Receptor',
    });
    expect(mixed.status).toBe(422);
    expect(mixed.body.error).toBe('MIXED_CUSTOMER_BATCH');

    const notReady = await makeShipment(branch.id, customer.id, admin.id, 'REGISTRADO');
    const badStatus = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send({
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, branchId: branch.id, shipmentIds: [s1.id, notReady.id], receivedByName: 'Receptor',
    });
    expect(badStatus.status).toBe(422);
    expect(badStatus.body.error).toBe('SHIPMENT_NOT_READY');
  });

  it('enforces roles and branch scope', async () => {
    const branch = await makeBranch();
    const otherBranch = await makeBranch();
    const customer = await makeCustomer();
    const admin = await makeUser('ADMIN', [otherBranch.id]);
    const cashier = await makeUser('CAJERO', [otherBranch.id]);
    const operator = await makeUser('OPERADOR_BODEGA', [branch.id]);
    const shipment = await makeShipment(branch.id, customer.id, admin.id);
    const body = {
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, branchId: branch.id, shipmentIds: [shipment.id], receivedByName: 'Receptor',
    };
    const forbiddenRole = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', tokenFor(operator, branch.id)).send(body);
    expect(forbiddenRole.status).toBe(403);
    const forbiddenBranch = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', tokenFor(cashier, otherBranch.id)).send(body);
    expect(forbiddenBranch.status).toBe(403);
    expect(forbiddenBranch.body.error).toBe('BRANCH_FORBIDDEN');
  });

  it('rejects batch delivery of COD shipment not fully collected', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const customer = await makeCustomer();
    const cod = await makeCodShipment(branch.id, customer.id, cashier.id, {
      totalBaseNio: '100.00',
      paidBaseNio: '100.00',
      codAmountNio: '50.00',
      codCollectedNio: '0.00',
    });
    const auth = tokenFor(cashier, branch.id);
    const response = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send({
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, branchId: branch.id, shipmentIds: [cod.id], receivedByName: 'Receptor',
    });
    expect(response.status).toBe(422);
    expect(response.body.error).toBe('COD_NOT_COLLECTED');
    const updated = await prisma.shipment.findUniqueOrThrow({ where: { id: cod.id } });
    expect(updated.status).toBe('EN_BODEGA_JINOTEGA');
  });

  it('delivers COD shipment fully paid at counter', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id]);
    const customer = await makeCustomer();
    const cod = await makeCodShipment(branch.id, customer.id, cashier.id, {
      totalBaseNio: '100.00',
      paidBaseNio: '100.00',
      codAmountNio: '50.00',
      codCollectedNio: '50.00',
    });
    const auth = tokenFor(cashier, branch.id);
    const response = await request(app).post('/api/v1/shipments/batch-deliver').set('Authorization', auth).send({
      idempotencyKey: crypto.randomUUID(), customerId: customer.id, branchId: branch.id, shipmentIds: [cod.id], receivedByName: 'Receptor',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    expect(response.body.replayed).toBe(false);
    expect(response.body.receipt.snapshot.codCollectedNio).toBe('50.00');
    created.receiptIds.push(response.body.receipt.id);
    const updated = await prisma.shipment.findUniqueOrThrow({ where: { id: cod.id } });
    expect(updated.status).toBe('ENTREGADO');
  });
});
