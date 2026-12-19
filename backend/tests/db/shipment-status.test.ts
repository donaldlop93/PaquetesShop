import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'shipments-status-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], branchIds: [] as string[], shipmentIds: [] as string[], warehouseReceiptIds: [] as string[], manifestIds: [] as string[] };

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
      code: `ST_${tag}`.toUpperCase().slice(0, 20),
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

async function makeUser(tag: string, role: UserRole, branchId: string) {
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `ss_${tag}_${id}`,
      email: `ss_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return { user, branchId };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function makeShipment(auth: string, branchId: string) {
  const tariff = await prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
  const response = await request(app)
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      tariffId: tariff.id,
      weightLb: '2.5',
      description: `Paquete estado ${suffix()}`,
      paymentMode: 'FREIGHT_COLLECT',
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; trackingCode: string; version: number };
}

async function cleanup() {
  if (created.shipmentIds.length) {
    await prisma.shipmentIncident.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.auditLog.deleteMany({ where: { entityType: 'Shipment', entityId: { in: created.shipmentIds } } });
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
    created.shipmentIds = [];
  }
  if (created.manifestIds.length) {
    await prisma.manifest.deleteMany({ where: { id: { in: created.manifestIds } } });
    created.manifestIds = [];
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

async function move(id: string, auth: string, toStatus: string, extra: Record<string, unknown> = {}) {
  return request(app)
    .patch(`/api/v1/shipments/${id}/status`)
    .set('Authorization', auth)
    .send({ toStatus, location: 'Bodega Jinotega', ...extra });
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('PATCH /api/v1/shipments/:id/status', () => {
  it('runs the full flow with WR, AWB, reconciliation and mandatory delivery record', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero', 'CAJERO', main.id);
    const operador = await makeUser('operador', 'OPERADOR_BODEGA', main.id);
    const repartidor = await makeUser('repartidor', 'REPARTIDOR', main.id);
    const authCajero = tokenFor(cajero.user, main.id);
    const authOperador = tokenFor(operador.user, main.id);
    const authRepartidor = tokenFor(repartidor.user, main.id);
    const shipment = await makeShipment(authCajero, main.id);

    const wr = `WR-${suffix()}`;
    const toMiami = await move(shipment.id, authOperador, 'EN_BODEGA_MIAMI', { warehouseReceipt: wr });
    expect(toMiami.status).toBe(200);
    expect(toMiami.body.shipment.status).toBe('EN_BODEGA_MIAMI');
    expect(toMiami.body.shipment.warehouseReceipt.number).toBe(wr.toUpperCase());
    expect(toMiami.body.shipment.warehouseReceipt.pieces).toBe(1);
    expect(toMiami.body.shipment.arrivedWarehouseAt).toBeTruthy();
    expect(toMiami.body.shipment.reconciliationStatus).toBe('PENDING_VALIDATION');
    expect(toMiami.body.shipment.events.at(-1)).toMatchObject({ fromStatus: 'REGISTRADO', toStatus: 'EN_BODEGA_MIAMI' });
    const wrRow = await prisma.warehouseReceipt.findUniqueOrThrow({ where: { number: wr.toUpperCase() } });
    created.warehouseReceiptIds.push(wrRow.id);

    const awb = `AWB-${suffix()}`;
    const toTransit = await move(shipment.id, authOperador, 'EN_TRANSITO', { awbNumber: awb });
    expect(toTransit.status).toBe(200);
    expect(toTransit.body.shipment.manifestId).toBeTruthy();
    expect(toTransit.body.shipment.reconciliationStatus).toBe('MATCHED');
    const manifest = await prisma.manifest.findUniqueOrThrow({ where: { awbNumber: awb.toUpperCase() } });
    created.manifestIds.push(manifest.id);
    expect(manifest.modality).toBe('AIR');

    expect((await move(shipment.id, authOperador, 'EN_PAIS_DESTINO')).status).toBe(200);
    const toJinotega = await move(shipment.id, authOperador, 'EN_BODEGA_JINOTEGA');
    expect(toJinotega.status).toBe(200);
    const enteredAt = toJinotega.body.shipment.enteredJinotegaAt;
    expect(enteredAt).toBeTruthy();
    expect((await move(shipment.id, authCajero, 'EN_RUTA_ENTREGA')).status).toBe(200);

    const missing = await move(shipment.id, authRepartidor, 'ENTREGADO');
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe('VALIDATION_ERROR');
    const missingProof = await move(shipment.id, authRepartidor, 'ENTREGADO', {
      deliveryRecord: { channel: 'MOTOMANDADO', receivedByName: 'María Pérez', gpsLat: 13.09, gpsLng: -86.0 },
    });
    expect(missingProof.status).toBe(400);

    const delivered = await move(shipment.id, authRepartidor, 'ENTREGADO', {
      deliveryRecord: {
        channel: 'MOTOMANDADO',
        receivedByName: 'María Pérez',
        receivedByDocument: '001-010190-0001A',
        deliveryNotes: 'Recibido en portón',
        gpsLat: 13.091, gpsLng: -86.001,
        proofPhotoUrl: '/api/v1/uploads/pod-1.jpg',
      },
    });
    expect(delivered.status).toBe(200);
    expect(delivered.body.shipment).toMatchObject({
      status: 'ENTREGADO',
      deliveryChannel: 'MOTOMANDADO',
      receivedByName: 'María Pérez',
      receivedByDocument: '001-010190-0001A',
      proofPhotoUrl: '/api/v1/uploads/pod-1.jpg',
      deliveredByUserId: repartidor.user.id,
    });
    expect(delivered.body.shipment.deliveredAt).toBeTruthy();
    expect(delivered.body.shipment.events.at(-1)).toMatchObject({ fromStatus: 'EN_RUTA_ENTREGA', toStatus: 'ENTREGADO' });
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'SHIPMENT_STATUS_CHANGED' } });
    expect(audit).toBeTruthy();

    const terminal = await move(shipment.id, authCajero, 'EN_BODEGA_JINOTEGA');
    expect(terminal.status).toBe(409);
    expect(terminal.body.error).toBe('SHIPMENT_TERMINAL_STATE');
  });

  it('allows failed attempt return without resetting Jinotega retention', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero2', 'CAJERO', main.id);
    const repartidor = await makeUser('repartidor2', 'REPARTIDOR', main.id);
    const authCajero = tokenFor(cajero.user, main.id);
    const authRepartidor = tokenFor(repartidor.user, main.id);
    const shipment = await makeShipment(authCajero, main.id);
    const originalEntered = new Date('2026-12-01T12:00:00.000Z');
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'EN_RUTA_ENTREGA', enteredJinotegaAt: originalEntered } });

    const response = await move(shipment.id, authRepartidor, 'EN_BODEGA_JINOTEGA', { notes: 'Cliente ausente' });
    expect(response.status).toBe(200);
    expect(response.body.shipment.status).toBe('EN_BODEGA_JINOTEGA');
    expect(response.body.shipment.enteredJinotegaAt).toBe(originalEntered.toISOString());
  });

  it('accepts counter delivery with receiver data and no GPS or photo', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero3', 'CAJERO', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'EN_BODEGA_JINOTEGA' } });
    const response = await move(shipment.id, auth, 'ENTREGADO', {
      deliveryRecord: { channel: 'EN_CAJA_MOSTRADOR', receivedByName: 'Juan López' },
    });
    expect(response.status).toBe(200);
    expect(response.body.shipment).toMatchObject({ status: 'ENTREGADO', deliveryChannel: 'EN_CAJA_MOSTRADOR', receivedByName: 'Juan López' });
  });

  it('rejects invalid transitions, terminal states, role violations and branch scope', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cajero = await makeUser('cajero4', 'CAJERO', main.id);
    const cajeroOther = await makeUser('cajero_other', 'CAJERO', other.id);
    const operador = await makeUser('operador4', 'OPERADOR_BODEGA', main.id);
    const repartidor = await makeUser('repartidor4', 'REPARTIDOR', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);

    expect((await request(app).patch(`/api/v1/shipments/${shipment.id}/status`).send({ toStatus: 'EN_BODEGA_MIAMI', location: 'X1' })).status).toBe(401);
    const skip = await move(shipment.id, auth, 'EN_TRANSITO');
    expect(skip.status).toBe(409);
    expect(skip.body.error).toBe('INVALID_STATUS_TRANSITION');

    const role = await move(shipment.id, tokenFor(repartidor.user, main.id), 'EN_BODEGA_MIAMI');
    expect(role.status).toBe(403);
    expect(role.body.error).toBe('ROLE_FORBIDDEN');

    const scope = await move(shipment.id, tokenFor(cajeroOther.user, other.id), 'EN_BODEGA_MIAMI');
    expect(scope.status).toBe(403);

    const toMiami = await move(shipment.id, auth, 'EN_BODEGA_MIAMI');
    expect(toMiami.status).toBe(200);
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'EN_BODEGA_JINOTEGA' } });
    const operadorRoute = await move(shipment.id, tokenFor(operador.user, main.id), 'EN_RUTA_ENTREGA');
    expect(operadorRoute.status).toBe(403);
    expect(operadorRoute.body.error).toBe('ROLE_FORBIDDEN');

    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'ANULADO' } });
    const annulled = await move(shipment.id, auth, 'EN_BODEGA_MIAMI');
    expect(annulled.status).toBe(409);
    expect(annulled.body.error).toBe('SHIPMENT_TERMINAL_STATE');
  });
});
