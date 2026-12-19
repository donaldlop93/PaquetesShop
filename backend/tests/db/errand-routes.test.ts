import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool, pool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'errand-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  employeeIds: [] as string[],
  errandIds: [] as string[],
  journalIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

let testBranchId = '';

async function makeUser(role: UserRole, withCourier = false) {
  const branch = await mainBranch();
  testBranchId = branch.id;
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `er_${tag}`,
      email: `er_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario errand ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  await prisma.userBranch.create({ data: { userId: user.id, branchId: branch.id } });
  let employeeId: string | null = null;
  if (withCourier) {
    const employee = await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        branchId: branch.id,
        nationalId: `ER-${tag}`,
        hireDate: new Date('2026-01-01'),
        baseSalaryNio: '15000.00',
        isCourier: true,
        vehiclePlate: 'M-54321',
      },
    });
    employeeId = employee.id;
    created.employeeIds.push(employee.id);
  }
  return { user, employeeId, branchId: branch.id };
}

function tokenFor(user: { id: string; role: UserRole }, employeeId: string | null = null) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId: testBranchId, employeeId }, SECRET, '1h')}`;
}

function baseErrand(courierId: string, overrides: Record<string, unknown> = {}) {
  return {
    branchId: testBranchId,
    courierId,
    type: 'COMPRA_ENCARGO',
    requesterName: 'Clienta Prueba',
    requesterPhone: '88881234',
    pickupAddress: 'Farmacia Central, Jinotega',
    dropoffAddress: 'Barrio El Centro',
    description: 'Compra de receta médica',
    purchaseAdvanceNio: '650.00',
    serviceFeeNio: '80.00',
    isInternalCompany: false,
    ...overrides,
  };
}

async function cleanup() {
  if (created.errandIds.length) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.errandIds } } });
    await prisma.generalErrand.deleteMany({ where: { id: { in: created.errandIds } } });
  }
  if (created.employeeIds.length) await prisma.employeeReceivable.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
  if (created.journalIds.length) {
    const client = await pool.connect();
    try {
      await client.query("SET session_replication_role = 'replica'");
      await client.query('DELETE FROM "JournalLine" WHERE "journalEntryId" = ANY($1)', [created.journalIds]);
      await client.query('DELETE FROM "JournalEntry" WHERE id = ANY($1)', [created.journalIds]);
    } finally {
      await client.query("SET session_replication_role = 'origin'").catch(() => undefined);
      client.release();
    }
  }
  if (created.employeeIds.length) await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  created.userIds = [];
  created.employeeIds = [];
  created.errandIds = [];
  created.journalIds = [];
}

beforeAll(async () => {
  await prisma.$connect();
  const branch = await mainBranch();
  testBranchId = branch.id;
});
afterEach(cleanup);
afterAll(async () => {
  await prisma.$disconnect();
  await closePool();
});

async function entriesForErrand(errandId: string) {
  const rows = await prisma.journalEntry.findMany({
    where: { sourceId: errandId },
    include: { lines: { include: { account: true } } },
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) if (!created.journalIds.includes(row.id)) created.journalIds.push(row.id);
  return rows;
}

describe('general errands', () => {
  it('creates an errand and posts purchase advance as third-party custody, never revenue', async () => {
    const admin = await makeUser('ADMIN');
    const courier = await makeUser('REPARTIDOR', true);
    const res = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!));

    expect(res.status).toBe(201);
    const errand = res.body.errand;
    created.errandIds.push(errand.id);
    expect(errand.errandCode).toMatch(/^MND-\d{4}-\d{5}$/);
    expect(errand.status).toBe('ASIGNADO');
    expect(errand.purchaseAdvanceNio).toBe('650.00');
    expect(errand.serviceFeeNio).toBe('80.00');
    expect(errand.advanceJournalEntryId).toBeTruthy();
    expect(errand.journalEntryId).toBeNull();

    const entries = await entriesForErrand(errand.id);
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry.sourceModule).toBe('ERRAND_ADVANCE');
    expect(entry.lines).toHaveLength(2);
    const byCode = (code: string) => entry.lines.find((line) => line.account.code === code)!;
    expect(byCode('1103.02').debitBase.toFixed(2)).toBe('650.00');
    expect(byCode('1103.02').creditBase.toFixed(2)).toBe('0.00');
    expect(byCode('1103.02').employeeId).toBe(courier.employeeId);
    expect(byCode('2103.02').creditBase.toFixed(2)).toBe('650.00');
    expect(entry.lines.some((line) => line.account.code === '4101.04')).toBe(false);
    expect(entry.lines.some((line) => line.account.code === '1101.01')).toBe(false);

    const receivable = await prisma.employeeReceivable.findFirst({ where: { generalErrandId: errand.id } });
    expect(receivable).toMatchObject({
      employeeId: courier.employeeId,
      branchId: testBranchId,
      sourceType: 'ERRAND_ADVANCE',
      status: 'OPEN',
      originJournalEntryId: errand.advanceJournalEntryId,
    });
    expect(receivable!.amountNio.toFixed(2)).toBe('650.00');
  });

  it('completes an errand, settles the advance and recognizes only the service fee as revenue; replays idempotently', async () => {
    const admin = await makeUser('ADMIN');
    const courier = await makeUser('REPARTIDOR', true);
    const createRes = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!));
    expect(createRes.status).toBe(201);
    const errandId = createRes.body.errand.id;
    created.errandIds.push(errandId);

    const completeBody = {
      completionLat: 13.0919,
      completionLng: -86.0011,
      proofPhotoUrl: '/api/v1/uploads/errand-proof.jpg',
      completionNotes: 'Entregado en recepción',
    };
    const completeRes = await request(app)
      .patch(`/api/v1/errands/${errandId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send(completeBody);
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.replayed).toBe(false);
    const completed = completeRes.body.errand;
    expect(completed.status).toBe('COMPLETADO');
    expect(completed.completedAt).toBeTruthy();
    expect(completed.journalEntryId).toBeTruthy();

    const entries = await entriesForErrand(errandId);
    expect(entries).toHaveLength(2);
    const completion = entries.find((entry) => entry.sourceModule === 'ERRAND')!;
    expect(completion.id).toBe(completed.journalEntryId);
    const byCode = (code: string) => completion.lines.find((line) => line.account.code === code)!;
    expect(byCode('2103.02').debitBase.toFixed(2)).toBe('650.00');
    expect(byCode('1103.02').creditBase.toFixed(2)).toBe('650.00');
    expect(byCode('1103.02').employeeId).toBe(courier.employeeId);
    expect(byCode('1101.01').debitBase.toFixed(2)).toBe('80.00');
    expect(byCode('4101.04').creditBase.toFixed(2)).toBe('80.00');

    const settled = await prisma.employeeReceivable.findFirst({ where: { generalErrandId: errandId } });
    expect(settled).toMatchObject({
      employeeId: courier.employeeId,
      sourceType: 'ERRAND_ADVANCE',
      status: 'SETTLED',
      settlementJournalEntryId: completion.id,
    });
    expect(settled!.settledAt).toBeTruthy();

    const replayRes = await request(app)
      .patch(`/api/v1/errands/${errandId}/complete`)
      .set('Authorization', tokenFor(admin.user))
      .send(completeBody);
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.errand.journalEntryId).toBe(completed.journalEntryId);
    expect(await entriesForErrand(errandId)).toHaveLength(2);
  });

  it('rejects service fees on internal company errands and allows zero-fee internal errands without journal', async () => {
    const admin = await makeUser('ADMIN');
    const courier = await makeUser('REPARTIDOR', true);
    const rejected = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!, { isInternalCompany: true, serviceFeeNio: '50.00', purchaseAdvanceNio: '0.00' }));
    expect(rejected.status).toBe(422);
    expect(rejected.body.error).toBe('INTERNAL_ERRAND_FEE_NOT_ALLOWED');

    const createdRes = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!, {
        type: 'TRAMITE_BANCARIO',
        requesterName: 'Paquetes Jinotega',
        isInternalCompany: true,
        purchaseAdvanceNio: '0.00',
        serviceFeeNio: '0.00',
      }));
    expect(createdRes.status).toBe(201);
    const errandId = createdRes.body.errand.id;
    created.errandIds.push(errandId);
    expect(createdRes.body.errand.advanceJournalEntryId).toBeNull();

    const completeRes = await request(app)
      .patch(`/api/v1/errands/${errandId}/complete`)
      .set('Authorization', tokenFor(courier.user, courier.employeeId))
      .send({ completionLat: 13.09, completionLng: -86.0 });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.errand.journalEntryId).toBeNull();
    expect(await entriesForErrand(errandId)).toHaveLength(0);
  });

  it('enforces RBAC, branch scope and courier ownership', async () => {
    const admin = await makeUser('ADMIN');
    const cashier = await makeUser('CAJERO');
    const warehouse = await makeUser('OPERADOR_BODEGA');
    const courierA = await makeUser('REPARTIDOR', true);
    const courierB = await makeUser('REPARTIDOR', true);

    const forbiddenCreate = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(warehouse.user))
      .send(baseErrand(courierA.employeeId!));
    expect(forbiddenCreate.status).toBe(403);

    const createA = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(cashier.user))
      .send(baseErrand(courierA.employeeId!, { purchaseAdvanceNio: '0.00', serviceFeeNio: '50.00' }));
    expect(createA.status).toBe(201);
    created.errandIds.push(createA.body.errand.id);
    const createB = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courierB.employeeId!, { purchaseAdvanceNio: '0.00', serviceFeeNio: '60.00' }));
    expect(createB.status).toBe(201);
    created.errandIds.push(createB.body.errand.id);

    const listA = await request(app)
      .get('/api/v1/errands')
      .query({ branchId: testBranchId })
      .set('Authorization', tokenFor(courierA.user, courierA.employeeId));
    expect(listA.status).toBe(200);
    expect(listA.body.errands.every((errand: { courier: { id: string } }) => errand.courier.id === courierA.employeeId)).toBe(true);
    expect(listA.body.errands.some((errand: { id: string }) => errand.id === createA.body.errand.id)).toBe(true);

    const otherComplete = await request(app)
      .patch(`/api/v1/errands/${createB.body.errand.id}/complete`)
      .set('Authorization', tokenFor(courierA.user, courierA.employeeId))
      .send({ completionLat: 13.09, completionLng: -86.0 });
    expect(otherComplete.status).toBe(403);
    expect(otherComplete.body.error).toBe('ERRAND_FORBIDDEN');

    const nonCourier = await makeUser('CAJERO');
    const invalidCourier = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(nonCourier.user.id));
    expect(invalidCourier.status).toBe(422);
    expect(invalidCourier.body.error).toBe('COURIER_INVALID');

    const missing = await request(app)
      .patch('/api/v1/errands/does-not-exist/complete')
      .set('Authorization', tokenFor(admin.user))
      .send({ completionLat: 13.09, completionLng: -86.0 });
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe('ERRAND_NOT_FOUND');
  });

  it('validates create and completion payloads and rejects non-positive money shapes', async () => {
    const admin = await makeUser('ADMIN');
    const courier = await makeUser('REPARTIDOR', true);
    const invalid = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!, { purchaseAdvanceNio: '-5', requesterName: 'X' }));
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toBe('VALIDATION_ERROR');

    const unauth = await request(app).get('/api/v1/errands');
    expect(unauth.status).toBe(401);

    const createdRes = await request(app)
      .post('/api/v1/errands')
      .set('Authorization', tokenFor(admin.user))
      .send(baseErrand(courier.employeeId!, { purchaseAdvanceNio: '0.00', serviceFeeNio: '70.00' }));
    expect(createdRes.status).toBe(201);
    const errandId = createdRes.body.errand.id;
    created.errandIds.push(errandId);
    const badComplete = await request(app)
      .patch(`/api/v1/errands/${errandId}/complete`)
      .set('Authorization', tokenFor(admin.user))
      .send({ completionLat: 120, completionLng: -86 });
    expect(badComplete.status).toBe(400);
    expect(badComplete.body.error).toBe('VALIDATION_ERROR');
  });
});
