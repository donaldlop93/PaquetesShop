import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'cargotrack-import-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  shipmentIds: [] as string[],
  customerPhones: [] as string[],
  wrNumbers: [] as string[],
  awbNumbers: [] as string[],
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
      code: `IMP_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal import ${tag}`,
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
      username: `imp_${tag}_${id}`,
      email: `imp_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  created.userIds.push(user.id);
  return { user, branchId: branchIds[0] };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

function csvEscape(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function makeCsv(rows: string[][], delimiter = ',') {
  return rows.map((row) => row.map(csvEscape).join(delimiter)).join('\n');
}

async function createShipmentViaApi(auth: string, branchId: string, overrides: Record<string, unknown> = {}) {
  const tariff = await prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
  const response = await request(app)
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      tariffId: tariff.id,
      weightLb: '2.5',
      description: 'Paquete de prueba importación',
      paymentMode: 'FREIGHT_COLLECT',
      ...overrides,
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; trackingCode: string; totalBaseNio: string };
}

async function cleanup() {
  const shipmentRows = await prisma.shipment.findMany({
    where: {
      OR: [
        ...(created.shipmentIds.length ? [{ id: { in: created.shipmentIds } }] : []),
        ...(created.customerPhones.length ? [{ customer: { phone: { in: created.customerPhones } } }] : []),
      ],
    },
    select: { id: true },
  });
  const shipmentIds = Array.from(new Set(shipmentRows.map((r) => r.id)));
  if (shipmentIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityType: 'Shipment', entityId: { in: shipmentIds } } });
    await prisma.shipmentIncident.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
  }
  if (created.wrNumbers.length) {
    await prisma.warehouseReceipt.deleteMany({ where: { number: { in: created.wrNumbers } } });
  }
  if (created.awbNumbers.length) {
    await prisma.manifest.deleteMany({ where: { awbNumber: { in: created.awbNumbers } } });
  }
  if (created.customerPhones.length) {
    const customers = await prisma.customer.findMany({ where: { phone: { in: created.customerPhones } }, select: { id: true } });
    const customerIds = customers.map((c) => c.id);
    if (customerIds.length) {
      await prisma.auditLog.deleteMany({ where: { entityType: 'Customer', entityId: { in: customerIds } } });
      await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    }
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.userIds = [];
  created.branchIds = [];
  created.shipmentIds = [];
  created.customerPhones = [];
  created.wrNumbers = [];
  created.awbNumbers = [];
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('POST /api/v1/shipments/import-cargotrack', () => {
  it('enforces auth, role, branch scope and CSV limits', async () => {
    const main = await mainBranch();
    const other = await makeBranch();
    const cajero = await makeUser('cajero', 'CAJERO', [main.id]);
    const contador = await makeUser('contador', 'CONTADOR', [main.id]);
    const auth = tokenFor(cajero.user, main.id);

    expect((await request(app).post('/api/v1/shipments/import-cargotrack').send({ csv: 'x' })).status).toBe(401);
    expect((await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', tokenFor(contador.user, main.id)).send({ csv: 'x' })).status).toBe(403);
    expect((await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: 'x', branchId: other.id })).status).toBe(403);
    expect((await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: 'solo,encabezado\n1,2' })).status).toBe(400);

    const header = 'tracking_tienda,peso_lb,modalidad\n';
    const tooMany = header + Array.from({ length: 2001 }, (_, i) => `T${i},1,AIR`).join('\n');
    const response = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: tooMany });
    expect(response.status).toBe(422);
    expect(response.body.error).toBe('CSV_TOO_MANY_ROWS');
  });

  it('dry-run classifies without writing; commit creates guides sharing WR/AWB and reimport is idempotent', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('new', 'CAJERO', [main.id]);
    const auth = tokenFor(cajero.user, main.id);
    const tag = suffix();
    const wr = `WR-T12B-${tag}`.toUpperCase();
    const awb = `AWB-T12B-${tag}`.toUpperCase();
    const phoneNational = `8${Math.floor(1000000 + Math.random() * 8999999)}`;
    const phone = `505${phoneNational}`;
    created.wrNumbers.push(wr);
    created.awbNumbers.push(awb);
    created.customerPhones.push(phone);
    const csv = makeCsv([
      ['wr', 'awb', 'package_number', 'tracking_tienda', 'cliente', 'whatsapp', 'modalidad', 'peso_lb', 'descripcion', 'modo_pago', 'iva_15'],
      [wr, awb, `PKG-${tag}-1`, `TBA${tag}1`, 'María José Núñez', phoneNational, 'Aéreo', '2.5', 'Ropa y artículos personales', 'POR_COBRAR', '15'],
      [wr, awb, `PKG-${tag}-2`, `TBA${tag}2`, 'María José Núñez', phoneNational, 'AIR', '1,5', 'Zapatos', 'FREIGHT_COLLECT', ''],
    ], ';');

    const draft = await request(app)
      .post('/api/v1/shipments/import-cargotrack')
      .set('Authorization', auth)
      .send({ csv, dryRun: true });
    expect(draft.status).toBe(200);
    expect(draft.body.summary).toMatchObject({ total: 2, nuevasGuias: 2, errores: 0 });
    expect(await prisma.customer.count({ where: { phone } })).toBe(0);
    expect(await prisma.warehouseReceipt.findUnique({ where: { number: wr } })).toBeNull();

    const committed = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv });
    expect(committed.status).toBe(200);
    expect(committed.body.summary).toMatchObject({ total: 2, nuevasGuias: 2, errores: 0 });
    const shipments = await prisma.shipment.findMany({ where: { warehouseReceipt: { number: wr } }, orderBy: { createdAt: 'asc' } });
    expect(shipments).toHaveLength(2);
    expect(shipments.every((s) => s.status === 'REGISTRADO' && s.manifestId !== null)).toBe(true);
    expect(shipments.map((s) => s.totalBaseNio.toFixed(2))).toEqual(['595.14', '357.09']);
    const receipt = await prisma.warehouseReceipt.findUniqueOrThrow({ where: { number: wr } });
    expect(receipt.pieces).toBe(2);
    expect(receipt.grossWeight.toFixed(4)).toBe('4.0000');
    expect(await prisma.customer.count({ where: { phone } })).toBe(1);

    const reimport = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv });
    expect(reimport.status).toBe(200);
    expect(reimport.body.summary).toMatchObject({ total: 2, nuevasGuias: 0, errores: 0 });
    expect(await prisma.shipment.count({ where: { warehouseReceipt: { number: wr } } })).toBe(2);
    const events = await prisma.shipmentEvent.count({ where: { shipmentId: { in: shipments.map((s) => s.id) } } });
    expect(events).toBe(4);
  });

  it('reconciles PENDING_VALIDATION guides and rejects ambiguous WR or mismatched identifiers', async () => {
    const main = await mainBranch();
    const cajero = await makeUser('reconcile', 'CAJERO', [main.id]);
    const auth = tokenFor(cajero.user, main.id);
    const tag = suffix();
    const wr = `WR-REC-${tag}`.toUpperCase();
    const awb = `AWB-REC-${tag}`.toUpperCase();
    created.wrNumbers.push(wr);
    created.awbNumbers.push(awb);

    const first = await createShipmentViaApi(auth, main.id, { carrierTracking: `TBA-REC-${tag}-A` });
    const second = await createShipmentViaApi(auth, main.id, { warehouseReceipt: { number: wr, pieces: 1, grossWeightLb: '2.5' }, carrierTracking: `TBA-REC-${tag}-B` });
    created.shipmentIds.push(first.id);
    const header = 'guia_pj,wr,awb,tracking_tienda,peso_lb';
    const reconcileCsv = makeCsv([header.split(','), [first.trackingCode, wr, awb, `TBA-REC-${tag}-A`, '2.5']]);
    const reconciled = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: reconcileCsv });
    expect(reconciled.status).toBe(200);
    expect(reconciled.body.rows[0].status).toBe('CONCILIAR_INGRESO');
    const updated = await prisma.shipment.findUniqueOrThrow({ where: { id: first.id } });
    expect(updated.reconciliationStatus).toBe('RESOLVED');
    expect(updated.warehouseReceiptId).toBeTruthy();
    expect(updated.manifestId).toBeTruthy();

    const ambiguousCsv = makeCsv([header.split(','), ['', wr, '', '', '2.5']]);
    const ambiguous = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: ambiguousCsv });
    expect(ambiguous.body.rows[0].status).toBe('ERROR');
    expect(ambiguous.body.rows[0].messages[0]).toContain('guías');

    const wrongWrCsv = makeCsv([header.split(','), [second.trackingCode, `WR-OTRO-${tag}`.toUpperCase(), '', '', '2.5']]);
    const wrongWr = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: wrongWrCsv });
    expect(wrongWr.body.rows[0].status).toBe('ERROR');
    expect(wrongWr.body.rows[0].messages[0]).toContain('no coincide');
  });

  it('recalculates weight discrepancies with frozen tariff, preserves paid amounts, and records terminal incidents once', async () => {
    const main = await mainBranch();
    const admin = await makeUser('weight', 'ADMIN', [main.id]);
    const auth = tokenFor(admin.user, main.id);
    const tag = suffix();
    const shipment = await createShipmentViaApi(auth, main.id, { weightLb: '2.5' });
    await prisma.shipment.update({ where: { id: shipment.id }, data: { paidBaseNio: '5.00' } });

    const header = 'guia_pj,peso_lb';
    const weightCsv = makeCsv([header.split(','), [shipment.trackingCode, '3.5']]);
    const adjusted = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: weightCsv });
    expect(adjusted.status).toBe(200);
    expect(adjusted.body.rows[0]).toMatchObject({
      status: 'DISCREPANCIA_PESO',
      weightBeforeLb: '2.5000',
      weightAfterLb: '3.5000',
      totalBeforeNio: shipment.totalBaseNio,
      totalAfterNio: '833.20',
      paidBaseNio: '5.00',
      saldoFavorNio: '0.00',
      saldoPendienteNio: '828.20',
    });
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(after.verifiedWeightLb?.toFixed(4)).toBe('3.5000');
    expect(after.weightDifferenceLb?.toFixed(4)).toBe('1.0000');
    expect(after.weightVerifiedById).toBe(admin.user.id);
    expect(after.totalBaseNio.toFixed(2)).toBe('833.20');
    expect(after.paidBaseNio.toFixed(2)).toBe('5.00');
    const eventsAfter = await prisma.shipmentEvent.count({ where: { shipmentId: shipment.id } });
    expect(await prisma.auditLog.count({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'SHIPMENT_WEIGHT_VERIFIED' } })).toBe(1);

    await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: weightCsv });
    expect(await prisma.shipmentEvent.count({ where: { shipmentId: shipment.id } })).toBe(eventsAfter);
    expect(await prisma.auditLog.count({ where: { entityType: 'Shipment', entityId: shipment.id, action: 'SHIPMENT_WEIGHT_VERIFIED' } })).toBe(1);

    const terminal = await createShipmentViaApi(auth, main.id, { weightLb: '2.5' });
    await prisma.shipment.update({ where: { id: terminal.id }, data: { status: 'ENTREGADO' } });
    const terminalCsv = makeCsv([header.split(','), [terminal.trackingCode, '4.5']]);
    const firstAttempt = await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: terminalCsv });
    expect(firstAttempt.body.rows[0]).toMatchObject({ status: 'DISCREPANCIA_PESO', incidentCreated: true });
    await request(app).post('/api/v1/shipments/import-cargotrack').set('Authorization', auth).send({ csv: terminalCsv });
    const terminalAfter = await prisma.shipment.findUniqueOrThrow({ where: { id: terminal.id } });
    expect(terminalAfter.verifiedWeightLb).toBeNull();
    expect(terminalAfter.totalBaseNio.toFixed(2)).toBe('595.14');
    expect(await prisma.shipmentIncident.count({ where: { shipmentId: terminal.id } })).toBe(1);
  });
});
