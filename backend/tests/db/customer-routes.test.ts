import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'customers-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], customerIds: [] as string[], phones: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function randomPhone() {
  const national = `8${Math.floor(1000000 + Math.random() * 8999999)}`;
  const phone = `505${national}`;
  created.phones.push(phone);
  return { national, phone };
}

async function makeUser(tag: string, role: UserRole) {
  const branch = await prisma.branch.findFirst({ where: { active: true }, select: { id: true } });
  if (!branch) throw new Error('No active branch in test DB');
  const id = suffix();
  const user = await prisma.user.create({
    data: {
      username: `cu_${tag}_${id}`,
      email: `cu_${tag}_${id}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario ${tag}`,
      role,
    },
  });
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch.id } });
  created.userIds.push(user.id);
  return { user, branchId: branch.id };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function cleanup() {
  if (created.customerIds.length || created.phones.length) {
    const rows = await prisma.customer.findMany({
      where: { OR: [{ id: { in: created.customerIds } }, { phone: { in: created.phones } }] },
      select: { id: true },
    });
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      await prisma.auditLog.deleteMany({ where: { entityType: 'Customer', entityId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { id: { in: ids } } });
    }
    created.customerIds = [];
    created.phones = [];
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
    created.userIds = [];
  }
}

beforeAll(async () => prisma.$connect());
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('customer routes', () => {
  it('requires authentication', async () => {
    expect((await request(app).get('/api/v1/customers')).status).toBe(401);
    expect((await request(app).post('/api/v1/customers').send({})).status).toBe(401);
  });

  it('creates a normalized customer with explicit opt-in and reuses it without overwriting validated data', async () => {
    const { user, branchId } = await makeUser('cajero_upsert', 'CAJERO');
    const auth = tokenFor(user, branchId);
    const { national, phone } = randomPhone();
    const name = `Ana Cliente ${suffix()}`;

    const first = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', auth)
      .send({
        fullName: name,
        phone: `+505 ${national.slice(0, 4)} ${national.slice(4)}`,
        email: `ana_${suffix()}@example.test`,
        address: 'Barrio Central, Jinotega',
        nationalIdOrRuc: '001-010190-0001A',
        whatsappOptIn: true,
      });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.customer).toMatchObject({
      code: expect.stringMatching(/^CLI-\d{3,}$/),
      fullName: name,
      phone,
      whatsappOptIn: true,
      optInSource: 'MOSTRADOR',
      creditEnabled: false,
      creditLimitNio: '0.00',
    });
    expect(first.body.customer.optInAt).toBeTruthy();
    const id = first.body.customer.id as string;
    created.customerIds.push(id);
    const originalEmail = first.body.customer.email;

    const audit = await prisma.auditLog.findFirst({ where: { entityType: 'Customer', entityId: id, action: 'CUSTOMER_CREATED' } });
    expect(audit?.userId).toBe(user.id);

    const second = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', auth)
      .send({
        fullName: `Nombre distinto ${suffix()}`,
        phone: phone.slice(3),
        fiscalName: 'Ana Cliente S.A.',
        whatsappOptIn: true,
      });
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.customer).toMatchObject({
      id,
      code: first.body.customer.code,
      fullName: name,
      email: originalEmail,
      phone,
      fiscalName: 'Ana Cliente S.A.',
      nationalIdOrRuc: '001-010190-0001A',
    });
    expect(await prisma.customer.count({ where: { phone } })).toBe(1);
    const updateAudit = await prisma.auditLog.findFirst({ where: { entityType: 'Customer', entityId: id, action: 'CUSTOMER_UPDATED' } });
    expect(updateAudit).not.toBeNull();
  });

  it('rejects credit fields from non-admin roles and lets ADMIN manage credit', async () => {
    const cajero = await makeUser('cajero_credit', 'CAJERO');
    const admin = await makeUser('admin_credit', 'ADMIN');
    const { national } = randomPhone();
    const base = { fullName: `Credito ${suffix()}`, phone: national };

    const forbidden = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', tokenFor(cajero.user, cajero.branchId))
      .send({ ...base, creditEnabled: true });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('CREDIT_FIELDS_FORBIDDEN');

    const createdByAdmin = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', tokenFor(admin.user, admin.branchId))
      .send({ ...base, creditEnabled: true, creditLimitNio: '1500.5' });
    expect(createdByAdmin.status).toBe(201);
    expect(createdByAdmin.body.customer).toMatchObject({ creditEnabled: true, creditLimitNio: '1500.50' });
    const id = createdByAdmin.body.customer.id as string;
    created.customerIds.push(id);

    const reused = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', tokenFor(admin.user, admin.branchId))
      .send({ ...base, fullName: `Otro nombre ${suffix()}`, creditEnabled: false, creditLimitNio: '0' });
    expect(reused.status).toBe(200);
    expect(reused.body.created).toBe(false);
    expect(reused.body.customer).toMatchObject({ creditEnabled: true, creditLimitNio: '1500.50' });

    const patchForbidden = await request(app)
      .patch(`/api/v1/customers/${id}`)
      .set('Authorization', tokenFor(cajero.user, cajero.branchId))
      .send({ creditLimitNio: '9999' });
    expect(patchForbidden.status).toBe(403);

    const patchAdmin = await request(app)
      .patch(`/api/v1/customers/${id}`)
      .set('Authorization', tokenFor(admin.user, admin.branchId))
      .send({ address: 'Nueva dirección', creditEnabled: false, creditLimitNio: '0' });
    expect(patchAdmin.status).toBe(200);
    expect(patchAdmin.body.customer).toMatchObject({ address: 'Nueva dirección', creditEnabled: false, creditLimitNio: '0.00' });
  });

  it('lists and searches globally for allowed roles and forbids REPARTIDOR', async () => {
    const admin = await makeUser('admin_search', 'ADMIN');
    const contador = await makeUser('contador_search', 'CONTADOR');
    const repartidor = await makeUser('repartidor_search', 'REPARTIDOR');
    const { national, phone } = randomPhone();
    const name = `Buscable ${suffix()}`;
    const createdCustomer = await request(app)
      .post('/api/v1/customers')
      .set('Authorization', tokenFor(admin.user, admin.branchId))
      .send({ fullName: name, phone: national });
    expect(createdCustomer.status).toBe(201);
    const id = createdCustomer.body.customer.id as string;
    const code = createdCustomer.body.customer.code as string;
    created.customerIds.push(id);

    for (const term of [name.split(' ')[0], code, phone.slice(-8)]) {
      const response = await request(app)
        .get('/api/v1/customers')
        .query({ search: term })
        .set('Authorization', tokenFor(contador.user, contador.branchId));
      expect(response.status).toBe(200);
      expect(response.body.customers.some((c: { id: string }) => c.id === id)).toBe(true);
    }

    const detail = await request(app)
      .get(`/api/v1/customers/${id}`)
      .set('Authorization', tokenFor(contador.user, contador.branchId));
    expect(detail.status).toBe(200);
    expect(detail.body.customer.id).toBe(id);

    const forbidden = await request(app)
      .get('/api/v1/customers')
      .set('Authorization', tokenFor(repartidor.user, repartidor.branchId));
    expect(forbidden.status).toBe(403);
  });
});
