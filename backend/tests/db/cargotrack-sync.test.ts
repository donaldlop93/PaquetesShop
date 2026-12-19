import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import type { CargoTrackConfig } from '../../src/integrations/cargotrack-client.js';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'cargotrack-sync-secret-0123456789-0123456789';

const cargotrackConfig: CargoTrackConfig = {
  baseUrl: 'https://gc.cargotrack.net/appl2.0/auto/api.asp',
  apiKey: 'TESTKEY1234',
  agentId: 'AGENT1',
  allowScrapeFallback: false,
  nodeEnv: 'production',
};

function makeApp(fetchImpl: typeof fetch) {
  return createApp({ prisma, jwtSecret: SECRET, cargotrack: cargotrackConfig, cargotrackFetch: fetchImpl });
}

function xmlWith(events: Array<{ code: string; description: string; date?: string; ref?: string }>) {
  const items = events
    .map(
      (e, i) =>
        `<event><ref>${e.ref ?? 'TBA0001'}</ref><date>${e.date ?? `2026-12-19 10:0${i}:00`}</date><code>${e.code}</code><description>${e.description}</description><pod>0</pod></event>`,
    )
    .join('');
  return `<?xml version="1.0"?><xml><shipment>${items}</shipment></xml>`;
}

const created = { userIds: [] as string[], branchIds: [] as string[], shipmentIds: [] as string[] };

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
      code: `CT_${tag}`.toUpperCase().slice(0, 20),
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
      username: `ct_${tag}_${id}`,
      email: `ct_${tag}_${id}@example.test`,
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
  const response = await request(createApp({ prisma, jwtSecret: SECRET }))
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      tariffId: tariff.id,
      weightLb: '1.5',
      description: `Paquete sync ${suffix()}`,
      paymentMode: 'FREIGHT_COLLECT',
      carrierTracking: 'TBA0001',
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; status: string; reconciliationStatus: string };
}

async function cleanup() {
  if (created.shipmentIds.length) {
    await prisma.shipmentIncident.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.auditLog.deleteMany({ where: { entityType: 'Shipment', entityId: { in: created.shipmentIds } } });
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
    created.shipmentIds = [];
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

describe('POST /api/v1/integrations/cargotrack/sync', () => {
  it('enforces role and branch scope', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cajero = await makeUser('cajero_scope', 'CAJERO', main.id);
    const cajeroOther = await makeUser('cajero_other', 'CAJERO', other.id);
    const repartidor = await makeUser('repartidor', 'REPARTIDOR', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    const fetchImpl = vi.fn(async () => new Response(xmlWith([{ code: '4', description: 'Recibido' }]), { status: 200 })) as unknown as typeof fetch;
    const app = makeApp(fetchImpl);

    expect((await request(app).post('/api/v1/integrations/cargotrack/sync').send({ shipmentId: shipment.id })).status).toBe(401);
    const forbiddenRole = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', tokenFor(repartidor.user, main.id)).send({ shipmentId: shipment.id });
    expect(forbiddenRole.status).toBe(403);
    const forbiddenBranch = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', tokenFor(cajeroOther.user, other.id)).send({ shipmentId: shipment.id });
    expect(forbiddenBranch.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('advances status from XML events, does not roll back and deduplicates events', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero_advance', 'CAJERO', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    const fetchImpl = vi.fn(async () =>
      new Response(
        xmlWith([
          { code: '4', description: 'Recibido' },
          { code: '14', description: 'En Tránsito' },
          { code: '15', description: 'Llegó al País de Destino' },
        ]),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const app = makeApp(fetchImpl);

    const first = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ synced: true, pendingValidation: true });
    expect(first.body.shipment.status).toBe('EN_PAIS_DESTINO');
    expect(first.body.shipment.reconciliationStatus).toBe('PENDING_VALIDATION');
    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'CARGO_TRACK_SYNCED' } });
    expect(audit).toBeTruthy();
    const requestedUrl = String((fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]);
    expect(requestedUrl).toContain('api_action=track');
    expect(requestedUrl).toContain('reference=TBA0001');
    const eventsAfterFirst = await prisma.shipmentEvent.count({ where: { shipmentId: shipment.id } });

    const second = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(second.status).toBe(200);
    expect(second.body.shipment.status).toBe('EN_PAIS_DESTINO');
    expect(await prisma.shipmentEvent.count({ where: { shipmentId: shipment.id } })).toBe(eventsAfterFirst);

    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'EN_BODEGA_JINOTEGA' } });
    const noRollback = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(noRollback.status).toBe(200);
    expect(noRollback.body.shipment.status).toBe('EN_BODEGA_JINOTEGA');
  });

  it('does not mark delivered without a delivery record and opens one incident', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero_delivered', 'CAJERO', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    await prisma.shipment.update({ where: { id: shipment.id }, data: { status: 'EN_TRANSITO' } });
    const fetchImpl = vi.fn(async () => new Response(xmlWith([{ code: '18', description: 'Entregado en Oficina' }]), { status: 200 })) as unknown as typeof fetch;
    const app = makeApp(fetchImpl);

    const first = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(first.status).toBe(200);
    expect(first.body.shipment.status).toBe('EN_TRANSITO');
    expect(first.body.shipment.reconciliationStatus).toBe('PENDING_VALIDATION');
    const incidents = await prisma.shipmentIncident.findMany({ where: { shipmentId: shipment.id, status: 'OPEN' } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0].description).toContain('18');

    await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(await prisma.shipmentIncident.count({ where: { shipmentId: shipment.id, status: 'OPEN' } })).toBe(1);
  });

  it('returns soft-guard failure without blocking the shipment when XML fails', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero_fail', 'CAJERO', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    const fetchImpl = vi.fn(async () => new Response('unavailable', { status: 503 })) as unknown as typeof fetch;
    const app = makeApp(fetchImpl);

    const response = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ synced: false, pendingValidation: true, error: 'CARGOTRACK_HTTP_ERROR' });
    expect(response.body.shipment.status).toBe('REGISTRADO');
    expect(response.body.shipment.reconciliationStatus).toBe('PENDING_VALIDATION');
    const incidents = await prisma.shipmentIncident.findMany({ where: { shipmentId: shipment.id, status: 'OPEN' } });
    expect(incidents).toHaveLength(1);
    expect(incidents[0].description).toContain('CARGOTRACK_SYNC_FAILED');
  });

  it('records unknown CargoTrack codes as events without changing status and deduplicates repeats', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('cajero_unknown', 'CAJERO', main.id);
    const auth = tokenFor(cajero.user, main.id);
    const shipment = await makeShipment(auth, main.id);
    const fetchImpl = vi.fn(async () => new Response(xmlWith([{ code: '99', description: 'Evento intermedio', date: '2026-12-19 12:00:00' }]), { status: 200 })) as unknown as typeof fetch;
    const app = makeApp(fetchImpl);

    const first = await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(first.status).toBe(200);
    expect(first.body.shipment.status).toBe('REGISTRADO');
    const rows = await prisma.shipmentEvent.findMany({ where: { shipmentId: shipment.id, notes: { contains: 'CargoTrack 99' } } });
    expect(rows).toHaveLength(1);
    expect(rows[0].notes).toContain('Evento intermedio');

    await request(app).post('/api/v1/integrations/cargotrack/sync').set('Authorization', auth).send({ shipmentId: shipment.id });
    expect(await prisma.shipmentEvent.count({ where: { shipmentId: shipment.id, notes: { contains: 'CargoTrack 99' } } })).toBe(1);
  });
});
