import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'overage-receivable-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });
const appNoHold = createApp({ prisma, jwtSecret: SECRET, overageIncomeHoldDays: 0 });

const created = {
  userIds: [] as string[],
  sessionIds: [] as string[],
  overageIds: [] as string[],
  receivableIds: [] as string[],
  employeeIds: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function mainBranch() {
  const branch = await prisma.branch.findFirst({ where: { code: 'JINOTEGA', active: true } });
  if (!branch) throw new Error('JINOTEGA branch not seeded');
  return branch;
}

async function makeUser(role: UserRole, branchId: string, withEmployee = false) {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `ovr_${tag}`,
      email: `ovr_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario cierre ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  let employeeId: string | null = null;
  if (withEmployee) {
    const employee = await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        branchId,
        nationalId: `OVID-${tag}`,
        hireDate: new Date('2026-01-01'),
        baseSalaryNio: '15000.00',
        isCourier: false,
      },
    });
    employeeId = employee.id;
    created.employeeIds.push(employeeId);
  }
  return { user, employeeId };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string, employeeId: string | null = null) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId }, SECRET, '1h')}`;
}

async function openSession(target: typeof app, auth: string, branchId: string, nio: string) {
  const response = await request(target)
    .post('/api/v1/cash-sessions/open')
    .set('Authorization', auth)
    .send({ branchId, openingCashNio: nio, openingCashUsd: '0.00' });
  expect(response.status).toBe(201);
  created.sessionIds.push(response.body.session.id);
  return response.body.session as { id: string };
}

async function closeSession(target: typeof app, auth: string, sessionId: string, nio: string) {
  const response = await request(target)
    .post(`/api/v1/cash-sessions/${sessionId}/close`)
    .set('Authorization', auth)
    .send({ countedCashNio: nio, countedCashUsd: '0.00' });
  expect(response.status).toBe(200);
  return response.body.session;
}

async function linesFor(entryId: string) {
  const entry = await prisma.journalEntry.findUniqueOrThrow({
    where: { id: entryId },
    include: { lines: { include: { account: true } } },
  });
  return entry.lines;
}

async function cleanup() {
  const sourceIds = [...created.sessionIds, ...created.overageIds, ...created.receivableIds];
  const entries = sourceIds.length
    ? await prisma.journalEntry.findMany({ where: { sourceId: { in: sourceIds } }, select: { id: true } })
    : [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (entries.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((e) => e.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
    }
    if (created.overageIds.length) await tx.cashOverage.deleteMany({ where: { id: { in: created.overageIds } } });
    if (created.receivableIds.length) await tx.employeeReceivable.deleteMany({ where: { id: { in: created.receivableIds } } });
    if (created.sessionIds.length) {
      await tx.employeeReceivable.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashOverage.deleteMany({ where: { cashSessionId: { in: created.sessionIds } } });
      await tx.cashRegisterSession.deleteMany({ where: { id: { in: created.sessionIds } } });
    }
  });
  if (created.employeeIds.length) await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  created.userIds = [];
  created.sessionIds = [];
  created.overageIds = [];
  created.receivableIds = [];
  created.employeeIds = [];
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

describe('cash overage resolution and employee receivable settlement', () => {
  it('reclassifies a pending overage against a target account without overwriting the original entry', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id, true);
    const contador = await makeUser('CONTADOR', branch.id);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const contadorAuth = tokenFor(contador.user, branch.id);
    const session = await openSession(app, cashierAuth, branch.id, '10.00');
    await closeSession(app, cashierAuth, session.id, '15.00');

    const overage = await prisma.cashOverage.findFirstOrThrow({ where: { cashSessionId: session.id } });
    created.overageIds.push(overage.id);
    expect(overage.status).toBe('PENDING_REVIEW');
    expect(overage.amountNio.toFixed(2)).toBe('5.00');

    const list = await request(app)
      .get(`/api/v1/cash-overages?branchId=${branch.id}&status=PENDING_REVIEW`)
      .set('Authorization', contadorAuth);
    expect(list.status).toBe(200);
    expect(list.body.overages.some((item: { id: string }) => item.id === overage.id)).toBe(true);

    const forbidden = await request(app)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', cashierAuth)
      .send({ resolution: 'RECLASSIFIED', targetAccountCode: '1103.01', reason: 'Cobro no registrado en sistema' });
    expect(forbidden.status).toBe(403);

    const incomeViaReclass = await request(app)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', contadorAuth)
      .send({ resolution: 'RECLASSIFIED', targetAccountCode: '4202.01', reason: 'Intento de reconocer ingreso sin permiso' });
    expect(incomeViaReclass.status).toBe(422);
    expect(incomeViaReclass.body.error).toBe('INVALID_TARGET_ACCOUNT');

    const resolved = await request(app)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', contadorAuth)
      .send({ resolution: 'RECLASSIFIED', targetAccountCode: '1103.01', reason: 'Cobro no registrado en sistema' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.overage.status).toBe('RECLASSIFIED');
    expect(resolved.body.overage.resolutionJournalEntryId).toBeTruthy();
    expect(resolved.body.overage.resolutionJournalEntryId).not.toBe(resolved.body.overage.journalEntryId);
    expect(resolved.body.overage.resolutionReason).toContain('Cobro no registrado');

    const lines = await linesFor(resolved.body.overage.resolutionJournalEntryId);
    const debit = lines.find((line) => line.account.code === '2104.03');
    const credit = lines.find((line) => line.account.code === '1103.01');
    expect(debit?.debitBase.toFixed(2)).toBe('5.00');
    expect(credit?.creditBase.toFixed(2)).toBe('5.00');

    const repeat = await request(app)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', contadorAuth)
      .send({ resolution: 'RECLASSIFIED', targetAccountCode: '1103.01', reason: 'Intento duplicado de resolución' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error).toBe('CASH_OVERAGE_ALREADY_RESOLVED');

    const audit = await prisma.auditLog.findFirst({ where: { action: 'CASH_OVERAGE_RECLASSIFIED', entityId: overage.id } });
    expect(audit).not.toBeNull();
  });

  it('recognizes an overage as income only for ADMIN after the hold period', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id, true);
    const contador = await makeUser('CONTADOR', branch.id);
    const admin = await makeUser('ADMIN', branch.id);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const session = await openSession(app, cashierAuth, branch.id, '10.00');
    await closeSession(app, cashierAuth, session.id, '14.00');
    const overage = await prisma.cashOverage.findFirstOrThrow({ where: { cashSessionId: session.id } });
    created.overageIds.push(overage.id);

    const contadorAttempt = await request(appNoHold)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', tokenFor(contador.user, branch.id))
      .send({ resolution: 'RECOGNIZED_AS_INCOME', reason: 'Sobrante sin identificar tras revisión' });
    expect(contadorAttempt.status).toBe(403);

    const tooEarly = await request(app)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', tokenFor(admin.user, branch.id))
      .send({ resolution: 'RECOGNIZED_AS_INCOME', reason: 'Sobrante sin identificar tras revisión' });
    expect(tooEarly.status).toBe(422);
    expect(tooEarly.body.error).toBe('OVERAGE_HOLD_PERIOD_ACTIVE');

    const recognized = await request(appNoHold)
      .post(`/api/v1/cash-overages/${overage.id}/resolve`)
      .set('Authorization', tokenFor(admin.user, branch.id))
      .send({ resolution: 'RECOGNIZED_AS_INCOME', reason: 'Sobrante sin identificar tras revisión' });
    expect(recognized.status).toBe(200);
    expect(recognized.body.overage.status).toBe('RECOGNIZED_AS_INCOME');
    const lines = await linesFor(recognized.body.overage.resolutionJournalEntryId);
    expect(lines.find((line) => line.account.code === '2104.03')?.debitBase.toFixed(2)).toBe('4.00');
    expect(lines.find((line) => line.account.code === '4202.01')?.creditBase.toFixed(2)).toBe('4.00');
  });

  it('settles an employee cash shortage by bank transfer and blocks double settlement', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id, true);
    const contador = await makeUser('CONTADOR', branch.id);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const contadorAuth = tokenFor(contador.user, branch.id);
    const session = await openSession(app, cashierAuth, branch.id, '100.00');
    await closeSession(app, cashierAuth, session.id, '90.00');
    const receivable = await prisma.employeeReceivable.findFirstOrThrow({ where: { cashSessionId: session.id } });
    created.receivableIds.push(receivable.id);
    expect(receivable.status).toBe('OPEN');
    expect(receivable.amountNio.toFixed(2)).toBe('10.00');

    const list = await request(app)
      .get(`/api/v1/hr/employee-ar?branchId=${branch.id}&status=OPEN`)
      .set('Authorization', contadorAuth);
    expect(list.status).toBe(200);
    expect(list.body.receivables.some((item: { id: string }) => item.id === receivable.id)).toBe(true);

    const forbidden = await request(app)
      .post(`/api/v1/hr/employee-ar/${receivable.id}/settle`)
      .set('Authorization', cashierAuth)
      .send({ method: 'BANK_TRANSFER' });
    expect(forbidden.status).toBe(403);

    const settled = await request(app)
      .post(`/api/v1/hr/employee-ar/${receivable.id}/settle`)
      .set('Authorization', contadorAuth)
      .send({ method: 'BANK_TRANSFER' });
    expect(settled.status).toBe(200);
    expect(settled.body.receivable.status).toBe('SETTLED');
    expect(settled.body.receivable.settledMethod).toBe('BANK_TRANSFER');
    const lines = await linesFor(settled.body.receivable.settlementJournalEntryId);
    expect(lines.find((line) => line.account.code === '1102.01')?.debitBase.toFixed(2)).toBe('10.00');
    expect(lines.find((line) => line.account.code === '1103.02')?.creditBase.toFixed(2)).toBe('10.00');

    const repeat = await request(app)
      .post(`/api/v1/hr/employee-ar/${receivable.id}/settle`)
      .set('Authorization', contadorAuth)
      .send({ method: 'BANK_TRANSFER' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error).toBe('RECEIVABLE_ALREADY_SETTLED');
  });

  it('settles an employee shortage as cash replenishment and adds it to expected cash', async () => {
    const branch = await mainBranch();
    const cashier = await makeUser('CAJERO', branch.id, true);
    const contador = await makeUser('CONTADOR', branch.id);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const contadorAuth = tokenFor(contador.user, branch.id);
    const shortageSession = await openSession(app, cashierAuth, branch.id, '50.00');
    await closeSession(app, cashierAuth, shortageSession.id, '40.00');
    const receivable = await prisma.employeeReceivable.findFirstOrThrow({ where: { cashSessionId: shortageSession.id } });
    created.receivableIds.push(receivable.id);

    const replenishSession = await openSession(app, cashierAuth, branch.id, '0.00');
    const missingSession = await request(app)
      .post(`/api/v1/hr/employee-ar/${receivable.id}/settle`)
      .set('Authorization', contadorAuth)
      .send({ method: 'CASH_REPLENISHMENT' });
    expect(missingSession.status).toBe(422);
    expect(missingSession.body.error).toBe('CASH_SESSION_REQUIRED');

    const settled = await request(app)
      .post(`/api/v1/hr/employee-ar/${receivable.id}/settle`)
      .set('Authorization', contadorAuth)
      .send({ method: 'CASH_REPLENISHMENT', cashSessionId: replenishSession.id });
    expect(settled.status).toBe(200);
    expect(settled.body.receivable.settlementCashSessionId).toBe(replenishSession.id);
    const lines = await linesFor(settled.body.receivable.settlementJournalEntryId);
    expect(lines.find((line) => line.account.code === '1101.01')?.debitBase.toFixed(2)).toBe('10.00');
    expect(lines.find((line) => line.account.code === '1103.02')?.creditBase.toFixed(2)).toBe('10.00');

    const close = await request(app)
      .post(`/api/v1/cash-sessions/${replenishSession.id}/close`)
      .set('Authorization', cashierAuth)
      .send({ countedCashNio: '10.00', countedCashUsd: '0.00' });
    expect(close.status).toBe(200);
    expect(close.body.session.expectedCashNio).toBe('10.00');
    expect(close.body.session.varianceNio).toBe('0.00');
  });
});
