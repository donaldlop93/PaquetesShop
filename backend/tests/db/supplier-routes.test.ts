import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'supplier-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  supplierIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

async function makeUser(role: UserRole, branchIds: string[]) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `sup_${tag}`,
      email: `sup_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario proveedor ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  return user;
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId: null }, SECRET, '1h')}`;
}

async function cleanup() {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (created.supplierIds.length) {
      const payables = await tx.payable.findMany({
        where: { supplierId: { in: created.supplierIds } },
        select: { id: true },
      });
      const payableIds = payables.map((p) => p.id);
      if (payableIds.length) {
        const payments = await tx.payablePayment.findMany({
          where: { payableId: { in: payableIds } },
          select: { id: true },
        });
        if (payments.length) {
          await tx.payablePaymentAllocation.deleteMany({
            where: { paymentId: { in: payments.map((p) => p.id) } },
          });
        }
        await tx.payablePaymentAllocation.deleteMany({
          where: { installment: { payableId: { in: payableIds } } },
        });
        await tx.payablePayment.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.payableInstallment.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.businessExpense.deleteMany({ where: { payableId: { in: payableIds } } });
        await tx.payable.deleteMany({ where: { id: { in: payableIds } } });
      }
      await tx.supplier.deleteMany({ where: { id: { in: created.supplierIds } } });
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
  created.supplierIds = [];
}

beforeAll(async () => {
  await prisma.$connect();
});

afterEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

describe('supplier routes', () => {
  it('crea, normaliza y lista proveedores', async () => {
    const branch = await mainBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    const tag = suffix();
    const rawCode = `prov${tag}`;
    const code = rawCode.toUpperCase();

    const create = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', auth)
      .send({
        code: ` ${rawCode} `,
        name: 'Proveedor Uno',
        rucOrEin: 'J0310000000000',
        currency: 'USD',
        phone: '88881111',
      });
    expect(create.status).toBe(201);
    expect(create.body.supplier.code).toBe(code);
    expect(create.body.supplier.currency).toBe('USD');
    expect(create.body.supplier.name).toBe('Proveedor Uno');
    expect(create.body.supplier.rucOrEin).toBe('J0310000000000');
    expect(create.body.supplier.phone).toBe('88881111');
    expect(typeof create.body.supplier.createdAt).toBe('string');
    created.supplierIds.push(create.body.supplier.id);

    const list = await request(app).get(`/api/v1/suppliers?q=${code}`).set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(list.body.suppliers.some((item: { code: string }) => item.code === code)).toBe(true);
  });

  it('rechaza codigo duplicado, rol CAJERO y moneda invalida', async () => {
    const branch = await mainBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const cajero = await makeUser('CAJERO', [branch.id]);
    const adminAuth = tokenFor(admin, branch.id);
    const cajeroAuth = tokenFor(cajero, branch.id);
    const tag = suffix();
    const rawCode = `dup${tag}`;

    const first = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', adminAuth)
      .send({ code: rawCode, name: 'Proveedor Primero', currency: 'NIO' });
    expect(first.status).toBe(201);
    created.supplierIds.push(first.body.supplier.id);

    const duplicate = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', adminAuth)
      .send({ code: rawCode.toUpperCase(), name: 'Proveedor Duplicado', currency: 'NIO' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('SUPPLIER_CODE_EXISTS');

    const forbiddenRole = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', cajeroAuth)
      .send({ code: `caj${tag}`, name: 'Proveedor Cajero', currency: 'NIO' });
    expect(forbiddenRole.status).toBe(403);

    const badCurrency = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', adminAuth)
      .send({ code: `eur${tag}`, name: 'Proveedor Euro', currency: 'EUR' });
    expect(badCurrency.status).toBe(400);
    expect(badCurrency.body.error).toBe('VALIDATION_ERROR');
  });

  it('actualiza proveedor y registra auditoria', async () => {
    const branch = await mainBranch();
    const admin = await makeUser('ADMIN', [branch.id]);
    const auth = tokenFor(admin, branch.id);
    const tag = suffix();

    const create = await request(app)
      .post('/api/v1/suppliers')
      .set('Authorization', auth)
      .send({ code: `upd${tag}`, name: 'Proveedor Original', currency: 'USD', phone: '88880000' });
    expect(create.status).toBe(201);
    const supplierId = create.body.supplier.id as string;
    created.supplierIds.push(supplierId);

    const update = await request(app)
      .patch(`/api/v1/suppliers/${supplierId}`)
      .set('Authorization', auth)
      .send({ name: 'Proveedor Editado', phone: '22220000' });
    expect(update.status).toBe(200);
    expect(update.body.supplier.name).toBe('Proveedor Editado');
    expect(update.body.supplier.phone).toBe('22220000');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'SUPPLIER_UPDATED', entityType: 'Supplier', entityId: supplierId },
    });
    expect(audit).not.toBeNull();
    expect(audit?.userId).toBe(admin.id);
  });

  it('CAJERO puede listar proveedores', async () => {
    const branch = await mainBranch();
    const cajero = await makeUser('CAJERO', [branch.id]);
    const auth = tokenFor(cajero, branch.id);
    const list = await request(app).get('/api/v1/suppliers').set('Authorization', auth);
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.suppliers)).toBe(true);
  });
});
