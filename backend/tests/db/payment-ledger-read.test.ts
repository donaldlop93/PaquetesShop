import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'payment-read-secret-0123456789-01234567';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  customerIds: [] as string[],
  shipmentIds: [] as string[],
  paymentIds: [] as string[],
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
      code: `T${tag.slice(0, 6)}`.toUpperCase(),
      name: `Sucursal ${tag}`,
      address: 'Prueba',
      phone: '22222222',
      latitude: 13.1,
      longitude: -86.0,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(role: UserRole, branchId: string) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `rd_${tag}`,
      email: `rd_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario lectura ${tag}`,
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
      code: `CLI-RD-${tag}`,
      fullName: `Cliente lectura ${tag}`,
      phone: `5058${Math.floor(Math.random() * 10000000).toString().padStart(7, '0')}`,
      ...overrides,
    },
  });
  created.customerIds.push(customer.id);
  return customer;
}

async function createShipment(auth: string, branchId: string, customerId: string) {
  const tariff = await prisma.tariff.findFirstOrThrow({ where: { isActive: true, modality: 'AIR' } });
  const response = await request(app)
    .post('/api/v1/shipments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      customerId,
      tariffId: tariff.id,
      weightLb: '1',
      description: 'Paquete lectura CxC',
      paymentMode: 'FREIGHT_COLLECT',
    });
  expect(response.status).toBe(201);
  created.shipmentIds.push(response.body.shipment.id);
  return response.body.shipment as { id: string; totalBaseNio: string; trackingCode: string };
}

async function createCreditPayment(auth: string, branchId: string, customerId: string, shipmentId: string, total: string) {
  const response = await request(app)
    .post('/api/v1/payments')
    .set('Authorization', auth)
    .send({
      idempotencyKey: crypto.randomUUID(),
      branchId,
      customerId,
      allocations: [{ shipmentId, amountBaseNio: total }],
      tenders: [],
      useCredit: true,
    });
  expect(response.status).toBe(201);
  created.paymentIds.push(response.body.payment.id);
  return response.body.payment as { id: string; receiptNumber: string; creditAmountNio: string };
}

async function cleanup() {
  const paymentIds = [...created.paymentIds];
  const shipmentIds = [...created.shipmentIds];
  const entries = await prisma.journalEntry.findMany({
    where: {
      OR: [
        ...(paymentIds.length ? [{ sourceId: { in: paymentIds } }] : []),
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
  created.paymentIds = [];
}

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('payment history and customer ledger read endpoints', () => {
  it('requires authentication and authorized roles', async () => {
    const orders = await request(app).get('/api/v1/payments');
    expect(orders.status).toBe(401);
    const ledger = await request(app).get('/api/v1/customers/unknown/ledger');
    expect(ledger.status).toBe(401);

    const branch = await mainBranch();
    const operator = await makeUser('OPERADOR_BODEGA', branch.id);
    const auth = tokenFor(operator, branch.id);
    const forbiddenLedger = await request(app).get('/api/v1/customers/unknown/ledger').set('Authorization', auth);
    expect(forbiddenLedger.status).toBe(403);
    expect(forbiddenLedger.body.error).toBe('FORBIDDEN');
    const forbiddenPayments = await request(app).get('/api/v1/payments').set('Authorization', auth);
    expect(forbiddenPayments.status).toBe(403);
  });

  it('lists payments by branch/customer and returns customer ledger with overdue detection', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const accountant = await makeUser('CONTADOR', branch.id);
    const accountantAuth = tokenFor(accountant, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const shipment = await createShipment(auth, branch.id, customer.id);
    const payment = await createCreditPayment(auth, branch.id, customer.id, shipment.id, shipment.totalBaseNio);

    const list = await request(app)
      .get(`/api/v1/payments?branchId=${branch.id}&customerId=${customer.id}`)
      .set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.payments).toHaveLength(1);
    expect(list.body.pagination.total).toBe(1);
    expect(list.body.payments[0].id).toBe(payment.id);
    expect(list.body.payments[0].receiptNumber).toBe(payment.receiptNumber);
    expect(list.body.payments[0].creditAmountNio).toBe(shipment.totalBaseNio);
    expect(list.body.payments[0].customer.fullName).toBe(customer.fullName);
    expect(list.body.payments[0].allocations[0].shipmentTrackingCode).toBe(shipment.trackingCode);

    const ledger = await request(app)
      .get(`/api/v1/customers/${customer.id}/ledger?branchId=${branch.id}`)
      .set('Authorization', accountantAuth);
    expect(ledger.status).toBe(200);
    expect(ledger.body.customer.id).toBe(customer.id);
    expect(ledger.body.summary.totalBalanceNio).toBe(shipment.totalBaseNio);
    expect(ledger.body.summary.overdueBalanceNio).toBe('0.00');
    expect(ledger.body.summary.openEntries).toBe(1);
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.entries[0].entryType).toBe('CREDIT_SALE');
    expect(ledger.body.entries[0].shipmentId).toBe(shipment.id);
    expect(ledger.body.entries[0].shipmentTrackingCode).toBe(shipment.trackingCode);
    expect(ledger.body.entries[0].paymentId).toBe(payment.id);
    expect(ledger.body.entries[0].receiptNumber).toBe(payment.receiptNumber);
    expect(ledger.body.entries[0].isOverdue).toBe(false);
    expect(ledger.body.entries[0].dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await prisma.customerLedgerEntry.updateMany({
      where: { paymentId: payment.id },
      data: { dueDate: new Date('2020-01-01T00:00:00.000Z') },
    });

    const overdue = await request(app)
      .get(`/api/v1/customers/${customer.id}/ledger?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(overdue.status).toBe(200);
    expect(overdue.body.summary.overdueBalanceNio).toBe(shipment.totalBaseNio);
    expect(overdue.body.entries[0].isOverdue).toBe(true);
  });

  it('lists only open-balance pending shipments for a customer beyond the general list page', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const open = await createShipment(auth, branch.id, customer.id);
    const paid = await createShipment(auth, branch.id, customer.id);

    const pay = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', auth)
      .send({
        idempotencyKey: crypto.randomUUID(),
        branchId: branch.id,
        customerId: customer.id,
        allocations: [{ shipmentId: paid.id, amountBaseNio: paid.totalBaseNio }],
        tenders: [
          {
            method: 'TRANSFER_NIO',
            currency: 'NIO',
            amountOrig: paid.totalBaseNio,
            referenceCode: 'REF-PENDING-001',
          },
        ],
      });
    expect(pay.status).toBe(201);
    created.paymentIds.push(pay.body.payment.id);

    const pending = await request(app)
      .get(`/api/v1/shipments/pending?branchId=${branch.id}&customerId=${customer.id}`)
      .set('Authorization', auth);
    expect(pending.status).toBe(200);
    expect(pending.body.shipments.map((item: { id: string }) => item.id)).toEqual([open.id]);
  });

  it('enforces branch scope and returns empty ledger for customer without debt', async () => {
    const branch = await mainBranch();
    const otherBranch = await makeBranch();
    const cashier = await makeUser('CAJERO', branch.id);
    const auth = tokenFor(cashier, branch.id);
    const admin = await makeUser('ADMIN', branch.id);
    const adminAuth = tokenFor(admin, branch.id);
    const customer = await makeCustomer({ creditEnabled: true, creditLimitNio: '5000.00' });
    const shipment = await createShipment(auth, branch.id, customer.id);
    await createCreditPayment(auth, branch.id, customer.id, shipment.id, shipment.totalBaseNio);

    const forbiddenList = await request(app)
      .get(`/api/v1/payments?branchId=${otherBranch.id}`)
      .set('Authorization', auth);
    expect(forbiddenList.status).toBe(403);
    expect(forbiddenList.body.error).toBe('BRANCH_FORBIDDEN');

    const forbiddenLedger = await request(app)
      .get(`/api/v1/customers/${customer.id}/ledger?branchId=${otherBranch.id}`)
      .set('Authorization', auth);
    expect(forbiddenLedger.status).toBe(403);
    expect(forbiddenLedger.body.error).toBe('BRANCH_FORBIDDEN');

    const adminRead = await request(app)
      .get(`/api/v1/customers/${customer.id}/ledger?branchId=${branch.id}`)
      .set('Authorization', adminAuth);
    expect(adminRead.status).toBe(200);

    const cleanCustomer = await makeCustomer();
    const empty = await request(app)
      .get(`/api/v1/customers/${cleanCustomer.id}/ledger?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(empty.status).toBe(200);
    expect(empty.body.summary.totalBalanceNio).toBe('0.00');
    expect(empty.body.entries).toEqual([]);

    const missing = await request(app)
      .get('/api/v1/customers/does-not-exist/ledger')
      .set('Authorization', auth);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('CUSTOMER_NOT_FOUND');
  });
});
