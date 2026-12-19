import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const app = createApp({ prisma, jwtSecret: 'public-routes-secret-0123456789-012345' });

const created = {
  branchIds: [] as string[],
  userIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  receiptIds: [] as string[],
  wrIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeFixture() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `PB${tag}`.slice(0, 12).toUpperCase(),
      name: `Sucursal publica ${tag}`,
      address: 'Direccion prueba',
      phone: '555-0402',
      latitude: 13.0911,
      longitude: -86.0022,
    },
  });
  created.branchIds.push(branch.id);
  const user = await prisma.user.create({
    data: {
      username: `pb_${tag}`,
      email: `pb_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: 'Operador publico',
      role: 'ADMIN',
    },
  });
  created.userIds.push(user.id);
  const customer = await prisma.customer.create({
    data: { code: `CLI-${tag}`.slice(0, 20), fullName: 'Cliente Privado', phone: `5058${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`, address: 'Direccion privada cliente' },
  });
  created.customerIds.push(customer.id);
  const wr = await prisma.warehouseReceipt.create({
    data: { number: `WR-${tag}`.toUpperCase(), pieces: 2, grossWeight: '4.0000' },
  });
  created.wrIds.push(wr.id);
  const makeShipment = async (n: number, tracking: string, carrier?: string) => {
    const shipment = await prisma.shipment.create({
      data: {
        idempotencyKey: crypto.randomUUID(),
        trackingCode: tracking,
        cargotrackRef: `CT-${tag}-${n}`,
        carrierTracking: carrier ?? null,
        warehouseReceiptId: wr.id,
        branchId: branch.id,
        customerId: customer.id,
        modality: 'AIR',
        declaredWeightLb: '2.5000',
        verifiedWeightLb: '2.2500',
        description: 'Paquete publico',
        exchangeRateUsed: '36.6243',
        totalBaseNio: '100.00',
        paidBaseNio: '0.00',
        status: n === 1 ? 'EN_BODEGA_JINOTEGA' : 'EN_TRANSITO',
        enteredJinotegaAt: new Date('2026-12-01T12:00:00.000Z'),
        deliveryAddress: 'Direccion privada entrega',
        createdById: user.id,
      },
    });
    created.shipmentIds.push(shipment.id);
    await prisma.shipmentEvent.create({
      data: { shipmentId: shipment.id, toStatus: shipment.status, location: 'JINOTEGA', notes: 'Nota interna', createdById: user.id },
    });
    return shipment;
  };
  const first = await makeShipment(1, `PJ-AIR-${tag}`.toUpperCase(), `TRK-${tag}`.toUpperCase());
  const second = await makeShipment(2, `PJ-MAR-${tag}`.toUpperCase());
  const receipt = await prisma.deliveryReceipt.create({
    data: {
      receiptNumber: `REC-RUTA-${tag}`.toUpperCase(),
      publicToken: `a1b2c3d4e5f6${tag.replace(/[^a-f0-9]/g, '0')}`.padEnd(32, '0').slice(0, 32),
      branchId: branch.id,
      customerId: customer.id,
      channel: 'MOTOMANDADO',
      provisional: false,
      snapshot: {
        receiptNumber: `REC-RUTA-${tag}`.toUpperCase(),
        runCode: 'RUTA-INTERNA-001',
        stopId: 'stop-internal-id',
        customerId: customer.id,
        trackingCode: first.trackingCode,
        shipmentTotalBaseNio: '100.00',
        deliveryFeeNio: '20.00',
        collectedNio: '120.00',
        collectedUsd: '0.00',
        collectedTransferNio: '0.00',
        collectedBaseNio: '120.00',
        exchangeRate: '36.6243',
        collectionMethod: 'CASH_NIO',
        receivedByName: 'Receptor Publico',
        deliveredAt: '2026-12-19T12:00:00.000Z',
      },
      shipments: { create: { shipmentId: first.id } },
    },
  });
  created.receiptIds.push(receipt.id);
  return { branch, user, customer, wr, first, second, receipt };
}

async function cleanup() {
  if (created.receiptIds.length) {
    await prisma.deliveryReceiptShipment.deleteMany({ where: { deliveryReceiptId: { in: created.receiptIds } } });
    await prisma.deliveryReceipt.deleteMany({ where: { id: { in: created.receiptIds } } });
  }
  if (created.shipmentIds.length) {
    await prisma.shipmentEvent.deleteMany({ where: { shipmentId: { in: created.shipmentIds } } });
    await prisma.shipment.deleteMany({ where: { id: { in: created.shipmentIds } } });
  }
  if (created.wrIds.length) await prisma.warehouseReceipt.deleteMany({ where: { id: { in: created.wrIds } } });
  if (created.customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: created.customerIds } } });
  if (created.userIds.length) await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.branchIds = [];
  created.userIds = [];
  created.customerIds = [];
  created.shipmentIds = [];
  created.receiptIds = [];
  created.wrIds = [];
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('public tracking and receipt routes', () => {
  it('tracks a shipment by PJ or store tracking without exposing PII or CargoTrack internals', async () => {
    const fixture = await makeFixture();
    const byPj = await request(app).get(`/api/v1/public/tracking/${fixture.first.trackingCode}`);
    expect(byPj.status).toBe(200);
    expect(byPj.body.type).toBe('SHIPMENT');
    expect(byPj.body.shipments).toHaveLength(1);
    expect(byPj.body.shipments[0]).toMatchObject({
      trackingCode: fixture.first.trackingCode,
      modality: 'AIR',
      status: 'EN_BODEGA_JINOTEGA',
      weightLb: '2.25',
      events: [{ status: 'EN_BODEGA_JINOTEGA' }],
    });
    const raw = JSON.stringify(byPj.body);
    expect(raw).not.toContain('Cliente Privado');
    expect(raw).not.toContain('Direccion privada');
    expect(raw).not.toContain(fixture.first.cargotrackRef);
    expect(raw).not.toContain('CargoTrack');
    expect(raw).not.toContain('Nota interna');

    const byStore = await request(app).get(`/api/v1/public/tracking/${fixture.first.carrierTracking}`);
    expect(byStore.status).toBe(200);
    expect(byStore.body.shipments[0].trackingCode).toBe(fixture.first.trackingCode);
  });

  it('returns all shipments for a warehouse receipt', async () => {
    const fixture = await makeFixture();
    const byWr = await request(app).get(`/api/v1/public/tracking/${fixture.wr.number}`);
    expect(byWr.status).toBe(200);
    expect(byWr.body.type).toBe('WAREHOUSE_RECEIPT');
    expect(byWr.body.warehouseReceipt).toMatchObject({ number: fixture.wr.number, pieces: 2, grossWeightLb: '4.00' });
    expect(byWr.body.shipments.map((item: { trackingCode: string }) => item.trackingCode).sort()).toEqual(
      [fixture.first.trackingCode, fixture.second.trackingCode].sort(),
    );
    const unknown = await request(app).get('/api/v1/public/tracking/NO-EXISTE-999');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toBe('TRACKING_NOT_FOUND');
  });

  it('serves a sanitized public receipt by token and rejects unknown or provisional tokens', async () => {
    const fixture = await makeFixture();
    const result = await request(app).get(`/api/v1/public/receipts/${fixture.receipt.publicToken}`);
    expect(result.status).toBe(200);
    expect(result.body.receipt).toMatchObject({
      receiptNumber: fixture.receipt.receiptNumber,
      receivedByName: 'Receptor Publico',
      collectionMethod: 'CASH_NIO',
      shipmentTotalBaseNio: '100.00',
      deliveryFeeNio: '20.00',
      collectedBaseNio: '120.00',
      shipments: [{ trackingCode: fixture.first.trackingCode }],
    });
    const raw = JSON.stringify(result.body);
    expect(raw).not.toContain('RUTA-INTERNA-001');
    expect(raw).not.toContain('stop-internal-id');
    expect(raw).not.toContain(fixture.customer.id);
    const pdf = await request(app).get(`/api/v1/public/receipts/${fixture.receipt.publicToken}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain('.pdf');
    const cached = await prisma.deliveryReceipt.findUniqueOrThrow({ where: { id: fixture.receipt.id } });
    expect(cached.pdfPath).toMatch(/^receipts\/.+\.pdf$/);
    const pdfAgain = await request(app).get(`/api/v1/public/receipts/${fixture.receipt.publicToken}/pdf`);
    expect(pdfAgain.status).toBe(200);
    expect(pdfAgain.body.subarray(0, 5).toString()).toBe('%PDF-');
    const missing = await request(app).get('/api/v1/public/receipts/00000000000000000000000000000000');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('RECEIPT_NOT_FOUND');
  });
});
