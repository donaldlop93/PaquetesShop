import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { toDecimal } from '../../src/utils/decimal';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'payroll-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = {
  userIds: [] as string[],
  branchIds: [] as string[],
  employeeIds: [] as string[],
  receivableIds: [] as string[],
  configIds: [] as string[],
  runIds: [] as string[],
  periodCodes: [] as string[],
};

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `PR_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal planilla ${tag}`,
      address: 'Direccion prueba',
      phone: '22223333',
      latitude: '13.0919000',
      longitude: '-86.0000000',
      geofenceRadiusM: 120,
      isMain: false,
      active: true,
    },
  });
  created.branchIds.push(branch.id);
  return branch;
}

async function makeUser(role: UserRole, branchIds: string[], withEmployee = true, salary = '20000.00') {
  const tag = suffix();
  const user = await prisma.user.create({
    data: {
      username: `pr_${tag}`,
      email: `pr_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario planilla ${tag}`,
      role,
    },
  });
  created.userIds.push(user.id);
  for (const branchId of branchIds) await prisma.userBranch.create({ data: { userId: user.id, branchId } });
  let employeeId: string | null = null;
  if (withEmployee) {
    const employee = await prisma.employeeProfile.create({
      data: {
        userId: user.id,
        branchId: branchIds[0],
        nationalId: `PRID-${tag}`,
        hireDate: new Date('2023-01-01'),
        baseSalaryNio: salary,
        isCourier: false,
      },
    });
    employeeId = employee.id;
    created.employeeIds.push(employee.id);
  }
  return { user, employeeId };
}

function tokenFor(user: { id: string; role: UserRole }, branchId: string, employeeId: string | null = null) {
  return `Bearer ${signAccessToken({ userId: user.id, role: user.role, branchId, employeeId }, SECRET, '1h')}`;
}

async function makePayrollConfig() {
  const config = await prisma.payrollConfig.create({
    data: {
      effectiveFrom: new Date('2026-01-02T00:00:00.000Z'),
      inssEmployeeRate: '0.0700',
      inssEmployerRate: '0.2150',
      inatecRate: '0.0200',
      vacationDaysPerMo: '2.5000',
      aguinaldoMonthlyPct: '0.0833',
      severanceMaxMonths: 5,
      inssSalaryCapNio: '50000.00',
      minWageNio: '10000.00',
      irBracketsJson: [
        { upTo: 100000, rate: 0, base: 0 },
        { upTo: 200000, rate: 0.15, base: 0 },
        { upTo: 350000, rate: 0.2, base: 15000 },
        { upTo: 500000, rate: 0.25, base: 45000 },
        { upTo: null, rate: 0.3, base: 82500 },
      ],
      isActive: true,
    },
  });
  created.configIds.push(config.id);
  return config;
}

function postPayroll(auth: string, body: Record<string, unknown>) {
  return request(app).post('/api/v1/hr/payroll-runs').set('Authorization', auth).send(body);
}

async function entryBySourceId(sourceId: string) {
  return prisma.journalEntry.findFirst({
    where: { sourceId, sourceModule: 'PAYROLL' },
    include: { lines: { include: { account: true } } },
  });
}

async function cleanup() {
  const runIds = [...created.runIds];
  const entries = runIds.length
    ? await prisma.journalEntry.findMany({
        where: { sourceId: { in: runIds }, sourceModule: 'PAYROLL' },
        select: { id: true },
      })
    : [];
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`);
    if (created.receivableIds.length) {
      await tx.employeeReceivable.deleteMany({ where: { id: { in: created.receivableIds } } });
    }
    if (entries.length) {
      await tx.journalLine.deleteMany({ where: { journalEntryId: { in: entries.map((e) => e.id) } } });
      await tx.journalEntry.deleteMany({ where: { id: { in: entries.map((e) => e.id) } } });
    }
    if (runIds.length) {
      await tx.payrollItem.deleteMany({ where: { payrollRunId: { in: runIds } } });
      await tx.payrollRun.deleteMany({ where: { id: { in: runIds } } });
    }
    if (created.employeeIds.length) {
      await tx.employeeReceivable.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
      await tx.attendanceRecord.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
      await tx.leaveRequest.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
      await tx.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
    }
    if (created.configIds.length) {
      await tx.payrollConfig.deleteMany({ where: { id: { in: created.configIds } } });
    }
    if (created.periodCodes.length) {
      await tx.accountingPeriod.deleteMany({ where: { periodCode: { in: created.periodCodes } } });
    }
    if (created.userIds.length) {
      await tx.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
      await tx.auditLog.deleteMany({ where: { entityId: { in: created.userIds } } });
      await tx.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
      await tx.user.deleteMany({ where: { id: { in: created.userIds } } });
    }
    if (created.branchIds.length) {
      await tx.branch.deleteMany({ where: { id: { in: created.branchIds } } });
    }
  });
  created.userIds = [];
  created.branchIds = [];
  created.employeeIds = [];
  created.receivableIds = [];
  created.configIds = [];
  created.runIds = [];
  created.periodCodes = [];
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

describe('payroll run routes', () => {
  it('emits monthly payroll with matrix #7 journal', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const response = await postPayroll(auth, { periodCode: '2026-11' });
    expect(response.status).toBe(201);
    expect(response.body.replayed).toBe(false);
    expect(response.body.run).toMatchObject({
      branchId: branch.id,
      periodCode: '2026-11',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      totalGrossNio: '20000.00',
      totalNetNio: '16963.33',
      totalInssEmpNio: '1400.00',
      totalInssPatNio: '4300.00',
      totalInatecNio: '400.00',
      totalIrNio: '1636.67',
    });
    expect(response.body.run.journalEntryId).toBeTruthy();
    const item = response.body.run.items[0];
    expect(item).toMatchObject({
      baseSalaryNio: '20000.00',
      commissionsNio: '0.00',
      grossIncomeNio: '20000.00',
      inssEmployeeNio: '1400.00',
      irTaxNio: '1636.67',
      otherDeductionsNio: '0.00',
      employeeReceivableDeductionNio: '0.00',
      netPayNio: '16963.33',
      inssEmployerNio: '4300.00',
      inatecNio: '400.00',
      vacationProvNio: '1666.67',
      aguinaldoProvNio: '1666.00',
      severanceProvNio: '1666.67',
    });
    expect(item.employeeName).toBe(contador.user.fullName);

    const entry = await entryBySourceId(response.body.run.id);
    expect(entry).not.toBeNull();
    expect(entry!.sourceModule).toBe('PAYROLL');
    expect(entry!.lines.find((l) => l.account.code === '5201.02')?.debitBase.toFixed(2)).toBe('20000.00');
    expect(entry!.lines.find((l) => l.account.code === '5201.03')?.debitBase.toFixed(2)).toBe('4700.00');
    expect(entry!.lines.find((l) => l.account.code === '5201.04')?.debitBase.toFixed(2)).toBe('4999.34');
    expect(entry!.lines.find((l) => l.account.code === '2104.01')?.creditBase.toFixed(2)).toBe('16963.33');
    expect(entry!.lines.find((l) => l.account.code === '2104.02')?.creditBase.toFixed(2)).toBe('7736.67');
    expect(entry!.lines.find((l) => l.account.code === '2105.01')?.creditBase.toFixed(2)).toBe('1666.67');
    expect(entry!.lines.find((l) => l.account.code === '2105.02')?.creditBase.toFixed(2)).toBe('1666.00');
    expect(entry!.lines.find((l) => l.account.code === '2105.03')?.creditBase.toFixed(2)).toBe('1666.67');
    const totalDebit = entry!.lines.reduce((s, l) => s.plus(l.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry!.lines.reduce((s, l) => s.plus(l.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'PAYROLL_RUN_POSTED', entityId: response.body.run.id },
    });
    expect(audit).not.toBeNull();
    created.runIds.push(response.body.run.id);
  });

  it('includes commissions in gross and IR calculation', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const response = await postPayroll(auth, {
      periodCode: '2026-11',
      commissions: [{ employeeId: contador.employeeId, amountNio: '5000.00' }],
    });
    expect(response.status).toBe(201);
    expect(response.body.run).toMatchObject({
      totalGrossNio: '25000.00',
      totalInssEmpNio: '1750.00',
      totalInssPatNio: '5375.00',
      totalInatecNio: '500.00',
      totalIrNio: '2566.67',
      totalNetNio: '20683.33',
    });
    expect(response.body.run.items[0]).toMatchObject({
      commissionsNio: '5000.00',
      grossIncomeNio: '25000.00',
      inssEmployeeNio: '1750.00',
      irTaxNio: '2566.67',
      vacationProvNio: '2083.33',
      aguinaldoProvNio: '2082.50',
      severanceProvNio: '2083.33',
      netPayNio: '20683.33',
    });
    const entry = await entryBySourceId(response.body.run.id);
    const totalDebit = entry!.lines.reduce((s, l) => s.plus(l.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry!.lines.reduce((s, l) => s.plus(l.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));
    created.runIds.push(response.body.run.id);
  });

  it('deducts other deductions and settles employee receivables', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const receivable = await prisma.employeeReceivable.create({
      data: {
        employeeId: contador.employeeId!,
        branchId: branch.id,
        sourceType: 'OTHER',
        amountNio: '1000.00',
        notes: 'adelanto',
      },
    });
    created.receivableIds.push(receivable.id);
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const response = await postPayroll(auth, {
      periodCode: '2026-11',
      otherDeductions: [{ employeeId: contador.employeeId, amountNio: '500.00' }],
    });
    expect(response.status).toBe(201);
    expect(response.body.run.items[0]).toMatchObject({
      otherDeductionsNio: '500.00',
      employeeReceivableDeductionNio: '1000.00',
      netPayNio: '15463.33',
    });

    const settled = await prisma.employeeReceivable.findUniqueOrThrow({ where: { id: receivable.id } });
    expect(settled.status).toBe('SETTLED');
    expect(settled.settlementJournalEntryId).toBe(response.body.run.journalEntryId);
    expect(settled.settledMethod).toBe('PAYROLL_DEDUCTION');

    const entry = await entryBySourceId(response.body.run.id);
    expect(entry!.lines.find((l) => l.account.code === '1103.02')?.creditBase.toFixed(2)).toBe('1000.00');
    expect(entry!.lines.find((l) => l.account.code === '2104.02')?.creditBase.toFixed(2)).toBe('8236.67');
    const totalDebit = entry!.lines.reduce((s, l) => s.plus(l.debitBase.toFixed(2)), toDecimal(0));
    const totalCredit = entry!.lines.reduce((s, l) => s.plus(l.creditBase.toFixed(2)), toDecimal(0));
    expect(totalDebit.toFixed(2)).toBe(totalCredit.toFixed(2));
    created.runIds.push(response.body.run.id);
  });

  it('rejects deductions exceeding available net', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const response = await postPayroll(auth, {
      periodCode: '2026-11',
      otherDeductions: [{ employeeId: contador.employeeId, amountNio: '20000.00' }],
    });
    expect(response.status).toBe(422);
    expect(response.body.error).toBe('PAYROLL_DEDUCTIONS_EXCEED_NET');
    expect(await prisma.payrollRun.count({ where: { branchId: branch.id } })).toBe(0);
    expect(await prisma.journalEntry.count({ where: { sourceModule: 'PAYROLL' } })).toBe(0);
  });

  it('rejects duplicate payroll run for same branch and period', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const first = await postPayroll(auth, { periodCode: '2026-11' });
    expect(first.status).toBe(201);
    created.runIds.push(first.body.run.id);

    const duplicate = await postPayroll(auth, { periodCode: '2026-11' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('PAYROLL_RUN_ALREADY_EXISTS');
    expect(await prisma.payrollRun.count({ where: { branchId: branch.id, periodCode: '2026-11' } })).toBe(1);
    expect(await prisma.journalEntry.count({ where: { sourceModule: 'PAYROLL' } })).toBe(1);

    const otherPeriod = await postPayroll(auth, { periodCode: '2026-12' });
    expect(otherPeriod.status).toBe(201);
    created.runIds.push(otherPeriod.body.run.id);
  });

  it('rejects when config missing and when accounting period closed', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);
    const periodCode = '2026-09';
    const endDate = new Date('2026-09-30T00:00:00.000Z');

    const activeConfigs = await prisma.payrollConfig.findMany({
      where: { isActive: true, effectiveFrom: { lte: endDate } },
      select: { id: true },
    });
    if (activeConfigs.length) {
      await prisma.payrollConfig.updateMany({
        where: { id: { in: activeConfigs.map((c) => c.id) } },
        data: { isActive: false },
      });
    }
    const missing = await postPayroll(auth, { periodCode });
    expect(missing.status).toBe(422);
    expect(missing.body.error).toBe('PAYROLL_CONFIG_MISSING');
    if (activeConfigs.length) {
      await prisma.payrollConfig.updateMany({
        where: { id: { in: activeConfigs.map((c) => c.id) } },
        data: { isActive: true },
      });
    }

    await makePayrollConfig();
    await prisma.accountingPeriod.create({
      data: { periodCode, startDate: new Date('2026-09-01T00:00:00.000Z'), endDate, status: 'CLOSED' },
    });
    created.periodCodes.push(periodCode);

    const closed = await postPayroll(auth, { periodCode });
    expect(closed.status).toBe(422);
    expect(closed.body.error).toBe('ACCOUNTING_PERIOD_CLOSED');
    expect(await prisma.payrollRun.count({ where: { branchId: branch.id } })).toBe(0);
    expect(await prisma.journalEntry.count({ where: { sourceModule: 'PAYROLL' } })).toBe(0);
  });

  it('enforces branch RBAC and roles', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const cashier = await makeUser('CAJERO', [branchA.id], true);
    const contadorA = await makeUser('CONTADOR', [branchA.id], true);
    const contadorB = await makeUser('CONTADOR', [branchB.id], true);
    const admin = await makeUser('ADMIN', [branchA.id, branchB.id], false);
    await makePayrollConfig();

    const cashierAuth = tokenFor(cashier.user, branchA.id, cashier.employeeId);
    const forbiddenRole = await postPayroll(cashierAuth, { periodCode: '2026-11' });
    expect(forbiddenRole.status).toBe(403);
    expect(forbiddenRole.body.error).toBe('FORBIDDEN');

    const contadorBAuth = tokenFor(contadorB.user, branchB.id, contadorB.employeeId);
    const foreignBranch = await postPayroll(contadorBAuth, { branchId: branchA.id, periodCode: '2026-11' });
    expect(foreignBranch.status).toBe(403);
    expect(foreignBranch.body.error).toBe('BRANCH_FORBIDDEN');

    const contadorAAuth = tokenFor(contadorA.user, branchA.id, contadorA.employeeId);
    const createdA = await postPayroll(contadorAAuth, { periodCode: '2026-11' });
    expect(createdA.status).toBe(201);
    created.runIds.push(createdA.body.run.id);
    const runId = createdA.body.run.id as string;

    const adminAuth = tokenFor(admin.user, branchB.id);
    const adminList = await request(app)
      .get(`/api/v1/hr/payroll-runs?branchId=${branchA.id}`)
      .set('Authorization', adminAuth);
    expect(adminList.status).toBe(200);
    expect(adminList.body.runs.map((r: { id: string }) => r.id)).toContain(runId);

    const ownList = await request(app).get('/api/v1/hr/payroll-runs').set('Authorization', contadorAAuth);
    expect(ownList.status).toBe(200);
    expect(ownList.body.runs.map((r: { id: string }) => r.id)).toEqual([runId]);

    const foreignDetail = await request(app)
      .get(`/api/v1/hr/payroll-runs/${runId}`)
      .set('Authorization', contadorBAuth);
    expect(foreignDetail.status).toBe(403);
    expect(foreignDetail.body.error).toBe('BRANCH_FORBIDDEN');
  });

  it('rejects invalid employee adjustment and non-month period', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const contadorA = await makeUser('CONTADOR', [branchA.id], true);
    const contadorB = await makeUser('CONTADOR', [branchB.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contadorA.user, branchA.id, contadorA.employeeId);

    const badPeriod = await postPayroll(auth, { periodCode: '2026-13' });
    expect(badPeriod.status).toBe(400);

    const foreignEmployee = await postPayroll(auth, {
      periodCode: '2026-11',
      commissions: [{ employeeId: contadorB.employeeId, amountNio: '100.00' }],
    });
    expect(foreignEmployee.status).toBe(422);
    expect(foreignEmployee.body.error).toBe('PAYROLL_EMPLOYEE_INVALID');
  });

  it('generates an internal payslip PDF for a payroll item', async () => {
    const branch = await makeBranch();
    const contador = await makeUser('CONTADOR', [branch.id], true);
    await makePayrollConfig();
    const auth = tokenFor(contador.user, branch.id, contador.employeeId);

    const createdRun = await postPayroll(auth, { periodCode: '2026-11' });
    expect(createdRun.status).toBe(201);
    const runId = createdRun.body.run.id as string;
    const itemId = createdRun.body.run.items[0].id as string;
    created.runIds.push(runId);

    const pdf = await request(app)
      .get(`/api/v1/hr/payroll-runs/${runId}/items/${itemId}/payslip.pdf`)
      .set('Authorization', auth);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/^(attachment|inline); filename="boleta-2026-11-.+\.pdf"$/);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.body.length).toBeGreaterThan(1000);
  });

  it('rejects payslip PDF for foreign branch, foreign item and CAJERO', async () => {
    const branchA = await makeBranch();
    const branchB = await makeBranch();
    const contadorA = await makeUser('CONTADOR', [branchA.id], true);
    const contadorB = await makeUser('CONTADOR', [branchB.id], true);
    const cashier = await makeUser('CAJERO', [branchA.id], true);
    await makePayrollConfig();

    const authA = tokenFor(contadorA.user, branchA.id, contadorA.employeeId);
    const authB = tokenFor(contadorB.user, branchB.id, contadorB.employeeId);
    const cashierAuth = tokenFor(cashier.user, branchA.id, cashier.employeeId);

    const runA = await postPayroll(authA, { periodCode: '2026-11' });
    expect(runA.status).toBe(201);
    const runAId = runA.body.run.id as string;
    const itemAId = runA.body.run.items[0].id as string;
    created.runIds.push(runAId);

    const runA2 = await postPayroll(authA, { periodCode: '2026-12' });
    expect(runA2.status).toBe(201);
    const runA2Id = runA2.body.run.id as string;
    created.runIds.push(runA2Id);

    const foreignBranch = await request(app)
      .get(`/api/v1/hr/payroll-runs/${runAId}/items/${itemAId}/payslip.pdf`)
      .set('Authorization', authB);
    expect(foreignBranch.status).toBe(403);
    expect(foreignBranch.body.error).toBe('BRANCH_FORBIDDEN');

    const foreignItem = await request(app)
      .get(`/api/v1/hr/payroll-runs/${runA2Id}/items/${itemAId}/payslip.pdf`)
      .set('Authorization', authA);
    expect(foreignItem.status).toBe(404);
    expect(foreignItem.body.error).toBe('PAYROLL_ITEM_NOT_FOUND');

    const cashierPdf = await request(app)
      .get(`/api/v1/hr/payroll-runs/${runAId}/items/${itemAId}/payslip.pdf`)
      .set('Authorization', cashierAuth);
    expect(cashierPdf.status).toBe(403);
    expect(cashierPdf.body.error).toBe('FORBIDDEN');
  });
});
