import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'shipments-create-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  shipmentIds: [] as string[],
  warehouseReceiptIds: [] as string[],
  customerIds: [] as string[],
  phones: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
}

function randomPhone() {
  const national = `8${Math.floor(1000000 + Math.random() * 8999999)}`;
  const phone = `505${national}`;
  created.phones.push(phone);
  return { national, phone };
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchId?: string) {
  const branch = branchId ?? (await mainBranch()).id;
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `sh_${tag}_${id}`,
      email: `sh_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch } });
  created.userIds.push(user.id);
  return { user, branchId: branch };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeTariff() {
  return prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
}

async function makeCustomerViaApi(auth: string) {
  const { national } = randomPhone();
  const response = await request(app)
    .post('/api/v1/customers')
    .set('Authorization', auth)
    .send({
      fullName: `Cliente Guía ${suffix()}`,
      phone: national,
      address: 'Barrio Los Pinos, Jinotega',
      whatsappOptIn: true,
    });
  expect(response.status).toBe(201);
  const id = response.body.customer.id as string;
  created.customerIds.push(id);
  return response.body.customer as { id: string; phone: string };
}

function shipmentBody(branchId: string, tariffId: string, customerId: string | null, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: crypto.randomUUID(),
    branchId,
    tariffId,
    customerId,
    weightLb: '1.45',
    description: 'Ropa y artículos personales',
    paymentMode: 'FREIGHT_COLLECT',
    ...overrides,
  };
}

async function cleanup() {
  const customerRows = created.phones.length
    ? await prisma.customer.findMany({ where: { phone: { in: created.phones } }, select: { id: true } })
    : [];
  const customerIds = Array.from(new Set([...created.customerIds, ...customerRows.map((r) => r.id)]));
  if (created.shipmentIds.length) {
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
  }
  if (created.warehouseReceiptIds.length) {
    await prisma.warehouseReceipt.deleteMany({ where: { id: { in: created.warehouseReceiptIds } } });
  }
  if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  created.shipmentIds = [];
  created.warehouseReceiptIds = [];
  created.customerIds = [];
  created.phones = [];
  created.branchIds = [];
  created.userIds = [];
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('POST /api/v1/shipments', () => {
  it('requires authentication and allowed role', async () => {
    const branch = await mainBranch();
    const tariff = await makeTariff();
    expect((await request(app).post('/api/v1/shipments').send({})).status).toBe(401);
    const { user, branchId } = await makeUser('contador', 'CONTADOR');
    const response = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', tokenFor(user, branchId))
      .send(shipmentBody(branch.id, tariff.id, null));
    expect(response.status).toBe(403);
  });

  it('creates a shipment with snapshots, initial event and audit trail', async () => {
    const branch = await mainBranch();
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('cajero_create', 'CAJERO');
    const auth = tokenFor(user, branchId);
    const customer = await makeCustomerViaApi(auth);

    const response = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(branch.id, tariff.id, customer.id, { weightLb: '1.45', carrierTracking: 'CT-778899' }));
    expect(response.status).toBe(201);
    expect(response.body.replayed).toBe(false);
    const shipment = response.body.shipment;
    created.shipmentIds.push(shipment.id);
    expect(shipment).toMatchObject({
      trackingCode: expect.stringMatching(/^PJ-AIR-\d{5,}$/),
      status: 'REGISTRADO',
      branchId: branch.id,
      customerId: customer.id,
      modality: 'AIR',
      declaredWeightLb: '1.4500',
      tariffRateSnapshot: '6.5000',
      isTaxableSnapshot: false,
      currency: 'USD',
      exchangeRateUsed: '36.6243',
      totalOriginal: '9.43',
      totalBaseNio: '345.37',
      specialFeeAmount: '0.00',
      discountPercent: '0.00',
      codAmountNio: '0.00',
      codCollectedNio: '0.00',
      paymentMode: 'FREIGHT_COLLECT',
      carrierTracking: 'CT-778899',
      deliveryAddress: 'Barrio Los Pinos, Jinotega',
      whatsappOptIn: true,
      version: 0,
    });
    expect(shipment.events).toHaveLength(1);
    expect(shipment.events[0]).toMatchObject({ fromStatus: null, toStatus: 'REGISTRADO', location: 'JINOTEGA', createdById: user.id });
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'SHIPMENT_CREATED' } });
    expect(audit?.userId).toBe(user.id);
  });

  it('replays the same idempotent request and rejects a reused key with different payload', async () => {
    const branch = await mainBranch();
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('cajero_idem', 'CAJERO');
    const auth = tokenFor(user, branchId);
    const body = shipmentBody(branch.id, tariff.id, null);

    const first = await request(app).post('/api/v1/shipments').set('Authorization', auth).send(body);
    expect(first.status).toBe(201);
    created.shipmentIds.push(first.body.shipment.id);

    const replay = await request(app).post('/api/v1/shipments').set('Authorization', auth).send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.shipment.id).toBe(first.body.shipment.id);
    expect(await prisma.shipment.count({ where: { idempotencyKey: body.idempotencyKey } })).toBe(1);
    const audits = await prisma.auditLog.findMany({ where: { entityType: 'Shipment', entityId: first.body.shipment.id, action: 'SHIPMENT_CREATED' } });
    expect(audits).toHaveLength(1);

    const conflict = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send({ ...body, weightLb: '2.00' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('concurrent requests with the same idempotency key create only one shipment', async () => {
    const branch = await mainBranch();
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('cajero_conc', 'CAJERO');
    const auth = tokenFor(user, branchId);
    const body = shipmentBody(branch.id, tariff.id, null);

    const responses = await Promise.all([
      request(app).post('/api/v1/shipments').set('Authorization', auth).send(body),
      request(app).post('/api/v1/shipments').set('Authorization', auth).send(body),
    ]);
    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 201]);
    expect(responses[0].body.shipment.id).toBe(responses[1].body.shipment.id);
    created.shipmentIds.push(responses[0].body.shipment.id);
  });

  it('creates and links a WarehouseReceipt shared by multiple shipments', async () => {
    const branch = await mainBranch();
    const tariff = await makeTariff();
    const { user, branchId } = await makeUser('cajero_wr', 'CAJERO');
    const auth = tokenFor(user, branchId);
    const wrNumber = `WR-${suffix()}`.toUpperCase();

    const first = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(branch.id, tariff.id, null, {
        warehouseReceipt: { number: wrNumber, pieces: 3, grossWeightLb: '12.5' },
      }));
    expect(first.status).toBe(201);
    const wrId = first.body.shipment.warehouseReceiptId as string;
    expect(wrId).toBeTruthy();
    created.shipmentIds.push(first.body.shipment.id);
    created.warehouseReceiptIds.push(wrId);
    expect(first.body.shipment.warehouseReceipt).toMatchObject({ number: wrNumber, pieces: 3, grossWeight: '12.5000' });

    const second = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(branch.id, tariff.id, null, {
        weightLb: '2',
        warehouseReceipt: { number: wrNumber.toLowerCase(), pieces: 9, grossWeightLb: '99' },
      }));
    expect(second.status).toBe(201);
    created.shipmentIds.push(second.body.shipment.id);
    expect(second.body.shipment.warehouseReceiptId).toBe(wrId);
    expect(second.body.shipment.warehouseReceipt.pieces).toBe(3);
    const stored = await prisma.warehouseReceipt.findUniqueOrThrow({ where: { id: wrId }, include: { shipments: true } });
    expect(stored.shipments).toHaveLength(2);

    const searchByWr = await request(app)
      .get('/api/v1/shipments')
      .query({ branchId: branch.id, search: wrNumber })
      .set('Authorization', auth);
    expect(searchByWr.status).toBe(200);
    expect(searchByWr.body.shipments.map((item: { id: string }) => item.id).sort()).toEqual(
      [first.body.shipment.id, second.body.shipment.id].sort(),
    );
  });

  it('enforces branch access and rejects legacy tax fields and invalid references', async () => {
    const main = await mainBranch();
    const tariff = await makeTariff();
    const otherCode = `B${suffix().slice(0, 6)}`.toUpperCase();
    const other = await prisma.branch.create({
      data: {
        code: otherCode,
        name: `Sucursal ${otherCode}`,
        address: 'Otra dirección',
        phone: '22223333',
        latitude: '13.1000000',
        longitude: '-86.0000000',
      },
    });
    created.branchIds.push(other.id);
    const { user, branchId } = await makeUser('cajero_scope', 'CAJERO');
    const auth = tokenFor(user, branchId);

    const forbidden = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(other.id, tariff.id, null));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('BRANCH_FORBIDDEN');

    for (const legacy of [{ applyTax: true }, { taxExempt: true }, { specialFeeAmount: '5.00' }]) {
      const response = await request(app)
        .post('/api/v1/shipments')
        .set('Authorization', auth)
        .send(shipmentBody(main.id, tariff.id, null, legacy));
      expect(response.status).toBe(400);
      expect(response.body.error).toBe('VALIDATION_ERROR');
    }

    const badKey = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(main.id, tariff.id, null, { idempotencyKey: 'not-a-uuid' }));
    expect(badKey.status).toBe(400);

    const missingCustomer = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', auth)
      .send(shipmentBody(main.id, tariff.id, 'missing-customer'));
    expect(missingCustomer.status).toBe(404);

    const admin = await makeUser('admin_scope', 'ADMIN');
    const allowedOther = await request(app)
      .post('/api/v1/shipments')
      .set('Authorization', tokenFor(admin.user, admin.branchId))
      .send(shipmentBody(other.id, tariff.id, null));
    expect(allowedOther.status).toBe(201);
    created.shipmentIds.push(allowedOther.body.shipment.id);
  });
});
