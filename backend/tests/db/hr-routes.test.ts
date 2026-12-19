import request from 'supertest';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signAccessToken } from '../../src/lib/jwt';
import { closePool } from './helpers';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const prisma = new PrismaClient({ datasources: { db: { url } } });
const SECRET = 'hr-routes-secret-0123456789-0123456789';
const app = createApp({ prisma, jwtSecret: SECRET });

const created = { userIds: [] as string[], branchIds: [] as string[], employeeIds: [] as string[] };

function suffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toLowerCase();
}

async function makeBranch() {
  const tag = suffix();
  const branch = await prisma.branch.create({
    data: {
      code: `HR_${tag}`.toUpperCase().slice(0, 20),
      name: `Sucursal rrhh ${tag}`,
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
      username: `hr_${tag}`,
      email: `hr_${tag}@example.test`,
      passwordHash: 'not-used',
      fullName: `Usuario rrhh ${tag}`,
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
        nationalId: `HRID-${tag}`,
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

async function cleanup() {
  if (created.employeeIds.length) {
    await prisma.attendanceRecord.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
    await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: created.employeeIds } } });
    await prisma.employeeProfile.deleteMany({ where: { id: { in: created.employeeIds } } });
  }
  if (created.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: created.userIds } } });
    await prisma.userBranch.deleteMany({ where: { userId: { in: created.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: created.userIds } } });
  }
  if (created.branchIds.length) await prisma.branch.deleteMany({ where: { id: { in: created.branchIds } } });
  created.userIds = [];
  created.branchIds = [];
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

describe('HR attendance, leave and benefits routes', () => {
  it('records attendance always with geofence and low-accuracy flags and supports idempotent replay', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const auth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const key = crypto.randomUUID();

    const inside = await request(app)
      .post('/api/v1/hr/attendance')
      .set('Authorization', auth)
      .send({
        idempotencyKey: key,
        type: 'CHECK_IN',
        latitude: 13.0919,
        longitude: -86.0,
        accuracyMeters: 10,
        isOfflineSync: true,
        clientRecordedAt: '2026-12-19T12:00:00.000Z',
      });
    expect(inside.status).toBe(201);
    expect(inside.body.record).toMatchObject({
      type: 'CHECK_IN',
      distanceMeters: '0.00',
      accuracyMeters: '10.00',
      outOfGeofenceFlag: false,
      lowAccuracyFlag: false,
      isOfflineSync: true,
      replayed: false,
    });

    const replay = await request(app)
      .post('/api/v1/hr/attendance')
      .set('Authorization', auth)
      .send({ idempotencyKey: key, type: 'CHECK_OUT', latitude: 13.0919, longitude: -86.0, accuracyMeters: 10 });
    expect(replay.status).toBe(200);
    expect(replay.body.record.id).toBe(inside.body.record.id);
    expect(replay.body.record.replayed).toBe(true);

    const farNoAccuracy = await request(app)
      .post('/api/v1/hr/attendance')
      .set('Authorization', auth)
      .send({ idempotencyKey: crypto.randomUUID(), type: 'CHECK_IN', latitude: 13.095, longitude: -86.0 });
    expect(farNoAccuracy.status).toBe(201);
    expect(farNoAccuracy.body.record.outOfGeofenceFlag).toBe(true);
    expect(Number(farNoAccuracy.body.record.distanceMeters)).toBeGreaterThan(120);
    expect(farNoAccuracy.body.record.lowAccuracyFlag).toBe(true);
    expect(farNoAccuracy.body.record.accuracyMeters).toBe('0.00');

    const ownList = await request(app)
      .get(`/api/v1/hr/attendance?branchId=${branch.id}`)
      .set('Authorization', auth);
    expect(ownList.status).toBe(200);
    expect(ownList.body.records).toHaveLength(2);
  });

  it('lets only ADMIN correct attendance with reason and audit trail', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const admin = await makeUser('ADMIN', [branch.id], false);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const adminAuth = tokenFor(admin.user, branch.id);
    const punch = await request(app)
      .post('/api/v1/hr/attendance')
      .set('Authorization', cashierAuth)
      .send({ idempotencyKey: crypto.randomUUID(), type: 'CHECK_IN', latitude: 13.0919, longitude: -86.0, accuracyMeters: 5 });
    expect(punch.status).toBe(201);
    const id = punch.body.record.id as string;

    const forbidden = await request(app)
      .post(`/api/v1/hr/attendance/${id}/correct`)
      .set('Authorization', cashierAuth)
      .send({ reason: 'Corrección de marca', type: 'CHECK_OUT' });
    expect(forbidden.status).toBe(403);

    const corrected = await request(app)
      .post(`/api/v1/hr/attendance/${id}/correct`)
      .set('Authorization', adminAuth)
      .send({ reason: 'Corrección autorizada por gerencia', type: 'CHECK_OUT' });
    expect(corrected.status).toBe(200);
    expect(corrected.body.record.type).toBe('CHECK_OUT');
    const audit = await prisma.auditLog.findFirst({ where: { action: 'ATTENDANCE_CORRECTED', entityId: id } });
    expect(audit).not.toBeNull();
  });

  it('manages leave requests and approves vacation updating days taken', async () => {
    const branch = await makeBranch();
    const cashier = await makeUser('CAJERO', [branch.id], true);
    const admin = await makeUser('ADMIN', [branch.id], false);
    const cashierAuth = tokenFor(cashier.user, branch.id, cashier.employeeId);
    const adminAuth = tokenFor(admin.user, branch.id);

    const createdLeave = await request(app)
      .post('/api/v1/hr/leave-requests')
      .set('Authorization', cashierAuth)
      .send({
        type: 'VACATION',
        startDate: '2026-12-21',
        endDate: '2026-12-22',
        reason: 'Viaje familiar programado',
      });
    expect(createdLeave.status).toBe(201);
    expect(createdLeave.body.leaveRequest).toMatchObject({ status: 'PENDING', daysCount: '2.00' });
    const leaveId = createdLeave.body.leaveRequest.id as string;

    const forbidden = await request(app)
      .post(`/api/v1/hr/leave-requests/${leaveId}/approve`)
      .set('Authorization', cashierAuth)
      .send({ decision: 'APPROVED' });
    expect(forbidden.status).toBe(403);

    const approved = await request(app)
      .post(`/api/v1/hr/leave-requests/${leaveId}/approve`)
      .set('Authorization', adminAuth)
      .send({ decision: 'APPROVED' });
    expect(approved.status).toBe(200);
    expect(approved.body.leaveRequest.status).toBe('APPROVED');
    const employee = await prisma.employeeProfile.findUniqueOrThrow({ where: { id: cashier.employeeId! } });
    expect(employee.vacationDaysTaken.toFixed(2)).toBe('2.00');

    const repeat = await request(app)
      .post(`/api/v1/hr/leave-requests/${leaveId}/approve`)
      .set('Authorization', adminAuth)
      .send({ decision: 'REJECTED' });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error).toBe('LEAVE_REQUEST_ALREADY_RESOLVED');
  });

  it('exposes benefits preview with MITRAB and DGI calculations and role scope', async () => {
    const branch = await makeBranch();
    const employee = await makeUser('CAJERO', [branch.id], true, '20000.00');
    const other = await makeUser('CAJERO', [branch.id], true, '15000.00');
    const contador = await makeUser('CONTADOR', [branch.id], false);
    const employeeAuth = tokenFor(employee.user, branch.id, employee.employeeId);
    const otherAuth = tokenFor(other.user, branch.id, other.employeeId);
    const contadorAuth = tokenFor(contador.user, branch.id);

    const own = await request(app)
      .get(`/api/v1/hr/employees/${employee.employeeId}/benefits-preview?asOfDate=2026-12-19`)
      .set('Authorization', employeeAuth);
    expect(own.status).toBe(200);
    expect(own.body.preview).toMatchObject({
      employeeId: employee.employeeId,
      monthlySalaryNio: '20000.00',
      vacationBalance: { balanceDays: '120.67' },
      inss: { employeeNio: '1400.00', employerNio: '4300.00', inatecNio: '400.00', minimumWageWarning: false },
      ir: { monthlyRetentionNio: '1636.67' },
    });
    expect(own.body.preview.severance.amountNio).toBe('73626.67');

    const forbiddenOther = await request(app)
      .get(`/api/v1/hr/employees/${employee.employeeId}/benefits-preview`)
      .set('Authorization', otherAuth);
    expect(forbiddenOther.status).toBe(403);

    const allowedContador = await request(app)
      .get(`/api/v1/hr/employees/${employee.employeeId}/benefits-preview?asOfDate=2026-12-19`)
      .set('Authorization', contadorAuth);
    expect(allowedContador.status).toBe(200);
  });

  it('lets ADMIN create and update employee profiles and forbids other roles', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id], false);
    const target = await makeUser('CAJERO', [branch.id], false);
    const contador = await makeUser('CONTADOR', [branch.id], false);
    const adminAuth = tokenFor(admin.user, branch.id);
    const contadorAuth = tokenFor(contador.user, branch.id);
    const nationalId = `NID-${suffix()}`;
    const payload = {
      userId: target.user.id,
      branchId: branch.id,
      nationalId,
      inssNumber: `INSS-${suffix()}`,
      hireDate: '2026-01-15',
      baseSalaryNio: '18000.00',
      isCourier: false,
    };
    const forbidden = await request(app).post('/api/v1/hr/employees').set('Authorization', contadorAuth).send(payload);
    expect(forbidden.status).toBe(403);
    const createdEmployee = await request(app).post('/api/v1/hr/employees').set('Authorization', adminAuth).send(payload);
    expect(createdEmployee.status).toBe(201);
    created.employeeIds.push(createdEmployee.body.employee.id);
    expect(createdEmployee.body.employee).toMatchObject({ userId: target.user.id, baseSalaryNio: '18000.00' });

    const updated = await request(app)
      .patch(`/api/v1/hr/employees/${createdEmployee.body.employee.id}`)
      .set('Authorization', adminAuth)
      .send({
        baseSalaryNio: '19500.00',
        isCourier: true,
        outsideGeofenceOk: true,
        vehiclePlate: 'M-12345',
        birthDate: '1990-05-15',
        gender: 'M',
        maritalStatus: 'CASADO',
        nationality: 'Nicaragüense',
        address: 'Barrio San Antonio, Jinotega',
        mobilePhone: '88881234',
        homePhone: '27821234',
        jobTitle: 'Mensajero',
        emergencyContactName: 'Ana Pérez',
        emergencyContactRelationship: 'Madre',
        emergencyContactPhone: '87771234',
        dependentsCount: 2,
        nationalId: `${nationalId}-U`,
        hireDate: '2026-01-20',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.employee).toMatchObject({
      baseSalaryNio: '19500.00',
      isCourier: true,
      outsideGeofenceOk: true,
      vehiclePlate: 'M-12345',
      birthDate: '1990-05-15',
      gender: 'M',
      maritalStatus: 'CASADO',
      nationality: 'Nicaragüense',
      address: 'Barrio San Antonio, Jinotega',
      mobilePhone: '50588881234',
      homePhone: '50527821234',
      jobTitle: 'Mensajero',
      emergencyContactName: 'Ana Pérez',
      emergencyContactRelationship: 'Madre',
      emergencyContactPhone: '50587771234',
      dependentsCount: 2,
      hireDate: '2026-01-20',
    });

    const incompleteEmergency = await request(app)
      .patch(`/api/v1/hr/employees/${createdEmployee.body.employee.id}`)
      .set('Authorization', adminAuth)
      .send({ emergencyContactPhone: null });
    expect(incompleteEmergency.status).toBe(422);
    expect(incompleteEmergency.body.error).toBe('EMERGENCY_CONTACT_INCOMPLETE');

    const invalidBirth = await request(app)
      .patch(`/api/v1/hr/employees/${createdEmployee.body.employee.id}`)
      .set('Authorization', adminAuth)
      .send({ birthDate: '2027-01-01' });
    expect(invalidBirth.status).toBe(422);
    expect(invalidBirth.body.error).toBe('INVALID_BIRTH_DATE');

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'EMPLOYEE_UPDATED', entityId: createdEmployee.body.employee.id },
      orderBy: { createdAt: 'desc' },
    });
    const metadata = audit?.metadata as { before?: Record<string, unknown>; after?: Record<string, unknown> } | null;
    expect(metadata?.before?.baseSalaryNio).toBe('18000.00');
    expect(metadata?.after?.baseSalaryNio).toBe('19500.00');
    expect(metadata?.after?.mobilePhone).toBe('50588881234');

    const cleared = await request(app)
      .patch(`/api/v1/hr/employees/${createdEmployee.body.employee.id}`)
      .set('Authorization', adminAuth)
      .send({ address: null, dependentsCount: null, emergencyContactName: null, emergencyContactPhone: null, emergencyContactRelationship: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.employee).toMatchObject({
      address: null,
      dependentsCount: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      emergencyContactRelationship: null,
    });

    const list = await request(app).get(`/api/v1/hr/employees?branchId=${branch.id}`).set('Authorization', contadorAuth);
    expect(list.status).toBe(200);
    expect(list.body.employees.some((item: { id: string }) => item.id === createdEmployee.body.employee.id)).toBe(true);
  });

  it('validates personal detail enums, phones, emergency relationship and dependents bounds on create', async () => {
    const branch = await makeBranch();
    const admin = await makeUser('ADMIN', [branch.id], false);
    const target = await makeUser('CAJERO', [branch.id], false);
    const adminAuth = tokenFor(admin.user, branch.id);
    const base = {
      userId: target.user.id,
      branchId: branch.id,
      nationalId: `NID-${suffix()}`,
      hireDate: '2026-01-15',
      baseSalaryNio: '18000.00',
    };
    const invalidPhone = await request(app)
      .post('/api/v1/hr/employees')
      .set('Authorization', adminAuth)
      .send({ ...base, mobilePhone: '1234' });
    expect(invalidPhone.status).toBe(422);
    expect(invalidPhone.body.error).toBe('INVALID_PHONE');

    const invalidGender = await request(app)
      .post('/api/v1/hr/employees')
      .set('Authorization', adminAuth)
      .send({ ...base, gender: 'X' });
    expect(invalidGender.status).toBe(400);

    const invalidDependents = await request(app)
      .post('/api/v1/hr/employees')
      .set('Authorization', adminAuth)
      .send({ ...base, dependentsCount: 31 });
    expect(invalidDependents.status).toBe(400);

    const relationshipOnly = await request(app)
      .post('/api/v1/hr/employees')
      .set('Authorization', adminAuth)
      .send({ ...base, emergencyContactRelationship: 'Madre' });
    expect(relationshipOnly.status).toBe(422);
    expect(relationshipOnly.body.error).toBe('EMERGENCY_CONTACT_INCOMPLETE');

    const createdEmployee = await request(app)
      .post('/api/v1/hr/employees')
      .set('Authorization', adminAuth)
      .send({
        ...base,
        birthDate: '1992-03-10',
        gender: 'F',
        maritalStatus: 'UNION_DE_HECHO',
        address: 'Colonia El Llano, Jinotega',
        mobilePhone: '77778888',
        jobTitle: 'Atención al cliente',
        emergencyContactName: 'Luis Pérez',
        emergencyContactRelationship: 'Hermano',
        emergencyContactPhone: '76665555',
        dependentsCount: 1,
      });
    expect(createdEmployee.status).toBe(201);
    created.employeeIds.push(createdEmployee.body.employee.id);
    expect(createdEmployee.body.employee).toMatchObject({
      birthDate: '1992-03-10',
      gender: 'F',
      maritalStatus: 'UNION_DE_HECHO',
      address: 'Colonia El Llano, Jinotega',
      mobilePhone: '50577778888',
      jobTitle: 'Atención al cliente',
      emergencyContactName: 'Luis Pérez',
      emergencyContactRelationship: 'Hermano',
      emergencyContactPhone: '50576665555',
      dependentsCount: 1,
    });
  });
});
