import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'shipments-list-cancel-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], branchIds: [] as string[], shipmentIds: [] as string[], warehouseReceiptIds: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toLowerCase();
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
      code: `TST_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal ${tag}`,
      address: 'Dirección de prueba',
      phone: '22223333',
      latitude: '13.100000',
      longitude: '-86.000000',
      geofenceRadiusM: 120,
      isMain: false,
      active: true,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(tag: string, role: UserRole, branchIds: string[]) {
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `sl_${tag}_${id}`,
      email: `sl_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  for (const branchId of branchIds) {
    await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  }
  created.userIds.push(user.id);
  return { user, branchId: branchIds[0] };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeShipment(auth: string, branchId: string, overrides: Record<string, unknown> = {}) {
  const tariff = await prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
  const response = await request(app)
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      tariffId: tariff.id,
      weightLb: '2.5',
      description: `Paquete de prueba ${suffix()}`,
      paymentMode: 'FREIGHT_COLLECT',
      ...overrides,
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; trackingCode: string; branchId: string; status: string; version: number };
}

async function cleanup() {
  if (created.shipmentIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityType: 'Shipment', entityId: { in: created.shipmentIds } } });
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
    created.shipmentIds = [];
  }
  if (created.warehouseReceiptIds.length) {
    await prisma.warehouseReceipt.deleteMany({ where: { id: { in: created.warehouseReceiptIds } } });
    created.warehouseReceiptIds = [];
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
  if (created.branchIds.length) {
    await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    created.branchIds = [];
  }
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('GET /api/v1/shipments and detail', () => {
  it('requires auth and forbids REPARTIDOR', async () => {
    const main = await mainBranch();
    expect((await request(app).get('/api/v1/shipments')).status).toBe(401);
    const { user } = await makeUser('repartidor', 'REPARTIDOR', [main.id]);
    const response = await request(app).get('/api/v1/shipments').set('Authorization', tokenFor(user, main.id));
    expect(response.status).toBe(403);
  });

  it('scopes non-admin users to their branches, supports filters and pagination, and returns detail with events', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cajeroMain = await makeUser('cajero_main', 'CAJERO', [main.id]);
    const cajeroBoth = await makeUser('cajero_both', 'CAJERO', [main.id, other.id]);
    const admin = await makeUser('admin', 'ADMIN', [main.id]);
    const authMain = tokenFor(cajeroMain.user, main.id);
    const authBoth = tokenFor(cajeroBoth.user, other.id);
    const authAdmin = tokenFor(admin.user, main.id);
    const shipmentMain = await makeShipment(authMain, main.id);
    const shipmentOther = await makeShipment(authBoth, other.id);

    const forbiddenList = await request(app).get(`/api/v1/shipments?branchId=${other.id}`).set('Authorization', authMain);
    expect(forbiddenList.status).toBe(403);

    const defaultList = await request(app).get('/api/v1/shipments').set('Authorization', authMain);
    expect(defaultList.status).toBe(200);
    const ids = (defaultList.body.shipments as Array<{ id: string }>).map((s) => s.id);
    expect(ids).toContain(shipmentMain.id);
    expect(ids).not.toContain(shipmentOther.id);

    const bothList = await request(app).get('/api/v1/shipments').set('Authorization', authBoth);
    const bothIds = (bothList.body.shipments as Array<{ id: string }>).map((s) => s.id);
    expect(bothIds).toEqual(expect.arrayContaining([shipmentMain.id, shipmentOther.id]));

    const adminOther = await request(app).get(`/api/v1/shipments?branchId=${other.id}`).set('Authorization', authAdmin);
    expect(adminOther.status).toBe(200);
    expect(adminOther.body.shipments.map((s: { id: string }) => s.id)).toContain(shipmentOther.id);
    expect(adminOther.body.shipments.map((s: { id: string }) => s.id)).not.toContain(shipmentMain.id);

    const byStatus = await request(app)
      .get('/api/v1/shipments?status=REGISTRADO')
      .set('Authorization', authMain);
    expect(byStatus.status).toBe(200);
    expect(byStatus.body.shipments.every((s: { status: string }) => s.status === 'REGISTRADO')).toBe(true);

    const bySearch = await request(app)
      .get(`/api/v1/shipments?search=${encodeURIComponent(shipmentMain.trackingCode)}`)
      .set('Authorization', authMain);
    expect(bySearch.body.shipments.map((s: { id: string }) => s.id)).toEqual([shipmentMain.id]);

    const paged = await request(app).get('/api/v1/shipments?page=1&limit=1').set('Authorization', authBoth);
    expect(paged.status).toBe(200);
    expect(paged.body.shipments).toHaveLength(1);
    expect(paged.body.pagination).toMatchObject({ page: 1, limit: 1 });
    expect(paged.body.pagination.total).toBeGreaterThanOrEqual(2);

    const detail = await request(app).get(`/api/v1/shipments/${shipmentMain.id}`).set('Authorization', authMain);
    expect(detail.status).toBe(200);
    expect(detail.body.shipment.events).toHaveLength(1);
    expect(detail.body.shipment.events[0]).toMatchObject({ toStatus: 'REGISTRADO' });

    const forbiddenDetail = await request(app).get(`/api/v1/shipments/${shipmentOther.id}`).set('Authorization', authMain);
    expect(forbiddenDetail.status).toBe(403);
    expect((await request(app).get('/api/v1/shipments/missing-id').set('Authorization', authAdmin)).status).toBe(404);
    expect((await request(app).get('/api/v1/shipments?status=BOGUS').set('Authorization', authMain)).status).toBe(400);
  });
});

describe('POST /api/v1/shipments/:id/cancel', () => {
  it('cancels a registered shipment with event and audit, and rejects a second cancellation', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cancel_cajero', 'CAJERO', [main.id]);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);

    const response = await request(app)
      .post(`/api/v1/shipments/${shipment.id}/cancel`)
      .set('Authorization', auth)
      .send({ reason: 'El cliente desistió de la compra' });
    expect(response.status).toBe(200);
    expect(response.body.shipment).toMatchObject({
      id: shipment.id,
      status: 'ANULADO',
      cancellationReason: 'El cliente desistió de la compra',
      version: shipment.version + 1,
    });
    expect(response.body.shipment.cancelledAt).toBeTruthy();
    expect(response.body.shipment.events.at(-1)).toMatchObject({ fromStatus: 'REGISTRADO', toStatus: 'ANULADO' });

    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'SHIPMENT_CANCELLED' } });
    expect(audit?.userId).toBe(cajero.user.id);

    const second = await request(app)
      .post(`/api/v1/shipments/${shipment.id}/cancel`)
      .set('Authorization', auth)
      .send({ reason: 'Intento duplicado de anulación' });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('SHIPMENT_ALREADY_CANCELLED');
  });

  it('validates roles, branch scope and reason', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cajeroMain = await makeUser('cancel_scope', 'CAJERO', [main.id]);
    const cajeroOther = await makeUser('cancel_other', 'CAJERO', [other.id]);
    const operador = await makeUser('cancel_operador', 'OPERADOR_BODEGA', [main.id]);
    const authMain = tokenFor(cajeroMain.user, main.id);
    const shipment = await makeShipment(authMain, main.id);

    expect((await request(app).post(`/api/v1/shipments/${shipment.id}/cancel`).send({ reason: 'Motivo válido' })).status).toBe(401);
    expect(
      (await request(app).post(`/api/v1/shipments/${shipment.id}/cancel`).set('Authorization', tokenFor(operador.user, main.id)).send({ reason: 'Motivo válido' })).status,
    ).toBe(403);
    expect(
      (await request(app).post(`/api/v1/shipments/${shipment.id}/cancel`).set('Authorization', tokenFor(cajeroOther.user, other.id)).send({ reason: 'Motivo válido' })).status,
    ).toBe(403);
    const shortReason = await request(app)
      .post(`/api/v1/shipments/${shipment.id}/cancel`)
      .set('Authorization', authMain)
      .send({ reason: 'abc' });
    expect(shortReason.status).toBe(400);
    expect(shortReason.body.error).toBe('VALIDATION_ERROR');
  });

  it('rejects non-cancellable statuses and paid shipments', async () => {
    const main = await mainBranch();
    const admin = await makeUser('cancel_admin', 'ADMIN', [main.id]);
    const auth = tokenFor(admin.user, main.id);

    for (const status of ['ENTREGADO', 'DEVUELTO', 'ABANDONADO', 'EN_RUTA_ENTREGA'] as const) {
      const shipment = await makeShipment(auth, main.id);
      await prisma.shipment.update({ where: { id: shipment.id }, data: { status } });
      const response = await request(app)
        .post(`/api/v1/shipments/${shipment.id}/cancel`)
        .set('Authorization', auth)
        .send({ reason: 'Motivo de prueba válido' });
      expect(response.status).toBe(409);
      expect(response.body.error).toBe('SHIPMENT_NOT_CANCELLABLE');
    }

    const paidShipment = await makeShipment(auth, main.id);
    await prisma.shipment.update({ where: { id: paidShipment.id }, data: { paidBaseNio: '15.00' } });
    const paidResponse = await request(app)
      .post(`/api/v1/shipments/${paidShipment.id}/cancel`)
      .set('Authorization', auth)
      .send({ reason: 'Motivo de prueba válido' });
    expect(paidResponse.status).toBe(409);
    expect(paidResponse.body.error).toBe('CANCEL_PAID_REQUIRES_REFUND');

    const jinotega = await makeShipment(auth, main.id);
    await prisma.shipment.update({ where: { id: jinotega.id }, data: { status: 'EN_BODEGA_JINOTEGA' } });
    const ok = await request(app)
      .post(`/api/v1/shipments/${jinotega.id}/cancel`)
      .set('Authorization', auth)
      .send({ reason: 'Anulación permitida en bodega' });
    expect(ok.status).toBe(200);
    expect(ok.body.shipment.status).toBe('ANULADO');
  });
});
