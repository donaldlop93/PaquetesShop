import { Prisma, type AttendanceType, type LeaveType, type PrismaClient, type UserRole } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { dateOnlyToUtcDate, formatDateOnly, isDateOnlyString, nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { haversineDistanceMeters } from '../utils/haversine.js';
import { normalizeNicaraguaPhone } from '../utils/phone.js';
import {
  calculateAguinaldoAccrued,
  calculateInss,
  calculateIrMonthly,
  calculateSeverance,
  calculateVacationBalance,
} from './mitrab.service.js';
import { writeAuditLog } from './audit.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const employeeInclude = {
  user: { select: { id: true, fullName: true, email: true, username: true, isActive: true } },
  branch: { select: { id: true, code: true, name: true } },
} satisfies Prisma.EmployeeProfileInclude;

type EmployeeWithRelations = Prisma.EmployeeProfileGetPayload<{ include: typeof employeeInclude }>;

export function serializeEmployee(employee: EmployeeWithRelations) {
  return {
    id: employee.id,
    userId: employee.userId,
    fullName: employee.user.fullName,
    email: employee.user.email,
    username: employee.user.username,
    branchId: employee.branchId,
    branch: employee.branch,
    nationalId: employee.nationalId,
    inssNumber: employee.inssNumber,
    birthDate: employee.birthDate ? formatDateOnly(employee.birthDate) : null,
    gender: employee.gender,
    maritalStatus: employee.maritalStatus,
    nationality: employee.nationality,
    address: employee.address,
    mobilePhone: employee.mobilePhone,
    homePhone: employee.homePhone,
    jobTitle: employee.jobTitle,
    emergencyContactName: employee.emergencyContactName,
    emergencyContactRelationship: employee.emergencyContactRelationship,
    emergencyContactPhone: employee.emergencyContactPhone,
    dependentsCount: employee.dependentsCount,
    hireDate: formatDateOnly(employee.hireDate),
    terminationDate: employee.terminationDate ? formatDateOnly(employee.terminationDate) : null,
    baseSalaryNio: employee.baseSalaryNio.toFixed(2),
    vacationDaysTaken: employee.vacationDaysTaken.toFixed(2),
    isCourier: employee.isCourier,
    vehiclePlate: employee.vehiclePlate,
    outsideGeofenceOk: employee.outsideGeofenceOk,
  };
}

interface EmployeePersonalDetailsInput {
  birthDate?: string | null;
  gender?: string | null;
  maritalStatus?: string | null;
  nationality?: string | null;
  address?: string | null;
  mobilePhone?: string | null;
  homePhone?: string | null;
  jobTitle?: string | null;
  emergencyContactName?: string | null;
  emergencyContactRelationship?: string | null;
  emergencyContactPhone?: string | null;
  dependentsCount?: number | null;
}

export interface CreateEmployeeInput extends EmployeePersonalDetailsInput {
  userId: string;
  branchId: string;
  nationalId: string;
  inssNumber?: string | null;
  hireDate: string;
  baseSalaryNio: string;
  isCourier?: boolean;
  vehiclePlate?: string | null;
  outsideGeofenceOk?: boolean;
}

export interface UpdateEmployeeInput extends EmployeePersonalDetailsInput {
  nationalId?: string;
  inssNumber?: string | null;
  hireDate?: string;
  baseSalaryNio?: string;
  isCourier?: boolean;
  vehiclePlate?: string | null;
  outsideGeofenceOk?: boolean;
  terminationDate?: string | null;
}

export async function listEmployees(prisma: PrismaClient, actor: AuthContext, branchId?: string) {
  if (actor.role !== 'ADMIN' && actor.role !== 'CONTADOR') throw new HttpError(403, 'FORBIDDEN');
  if (branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const where = branchId
    ? { branchId }
    : actor.role === 'ADMIN'
      ? {}
      : { branchId: { in: actor.branchIds } };
  const employees = await prisma.employeeProfile.findMany({
    where,
    include: employeeInclude,
    orderBy: { createdAt: 'asc' },
  });
  return employees.map(serializeEmployee);
}

function optionalText(value?: string | null): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function optionalPhone(value?: string | null): string | null {
  const text = optionalText(value);
  if (!text) return null;
  return normalizeNicaraguaPhone(text);
}

function validatePersonalDetails(input: EmployeePersonalDetailsInput, hireDate: string) {
  if (input.birthDate !== undefined && input.birthDate !== null) {
    if (!isDateOnlyString(input.birthDate)) throw new HttpError(422, 'INVALID_DATE');
    if (input.birthDate >= nicaraguaToday()) throw new HttpError(422, 'INVALID_BIRTH_DATE');
    if (input.birthDate >= hireDate) throw new HttpError(422, 'INVALID_BIRTH_DATE');
  }
  const emergencyName = optionalText(input.emergencyContactName);
  const emergencyPhone = optionalPhone(input.emergencyContactPhone);
  const emergencyRelationship = optionalText(input.emergencyContactRelationship);
  if ((emergencyName || emergencyPhone || emergencyRelationship) && (!emergencyName || !emergencyPhone)) {
    throw new HttpError(422, 'EMERGENCY_CONTACT_INCOMPLETE');
  }
  return {
    birthDate: input.birthDate ? dateOnlyToUtcDate(input.birthDate) : null,
    gender: optionalText(input.gender),
    maritalStatus: optionalText(input.maritalStatus),
    nationality: optionalText(input.nationality),
    address: optionalText(input.address),
    mobilePhone: optionalPhone(input.mobilePhone),
    homePhone: optionalPhone(input.homePhone),
    jobTitle: optionalText(input.jobTitle),
    emergencyContactName: emergencyName,
    emergencyContactRelationship: emergencyRelationship,
    emergencyContactPhone: emergencyPhone,
    dependentsCount: input.dependentsCount ?? null,
  };
}

export async function createEmployee(prisma: PrismaClient, input: CreateEmployeeInput, actor: AuthContext, ipAddress: string | null) {
  if (!isDateOnlyString(input.hireDate)) throw new HttpError(422, 'INVALID_DATE');
  const salary = roundHalfUp(input.baseSalaryNio);
  if (!salary.gt(0)) throw new HttpError(422, 'INVALID_SALARY');
  const personal = validatePersonalDetails(input, input.hireDate);
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: input.userId } });
      if (!user) throw new HttpError(404, 'USER_NOT_FOUND');
      const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
      if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');
      const employee = await tx.employeeProfile.create({
        data: {
          userId: input.userId,
          branchId: input.branchId,
          nationalId: input.nationalId,
          inssNumber: input.inssNumber?.trim() || null,
          ...personal,
          hireDate: dateOnlyToUtcDate(input.hireDate),
          baseSalaryNio: salary.toFixed(2),
          isCourier: Boolean(input.isCourier),
          vehiclePlate: input.vehiclePlate?.trim() || null,
          outsideGeofenceOk: Boolean(input.outsideGeofenceOk),
        },
        include: employeeInclude,
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'EMPLOYEE_CREATED',
        entityType: 'EmployeeProfile',
        entityId: employee.id,
        metadata: { branchId: employee.branchId, userId: employee.userId, baseSalaryNio: salary.toFixed(2) },
        ipAddress,
      });
      return employee;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'EMPLOYEE_CONFLICT');
    }
    throw error;
  }
}

export async function updateEmployee(prisma: PrismaClient, id: string, input: UpdateEmployeeInput, actor: AuthContext, ipAddress: string | null) {
  const existing = await prisma.employeeProfile.findUnique({ where: { id } });
  if (!existing) throw new HttpError(404, 'EMPLOYEE_NOT_FOUND');
  if (input.hireDate !== undefined && !isDateOnlyString(input.hireDate)) throw new HttpError(422, 'INVALID_DATE');
  if (input.terminationDate && !isDateOnlyString(input.terminationDate)) throw new HttpError(422, 'INVALID_DATE');
  const effectiveHire = input.hireDate ? dateOnlyToUtcDate(input.hireDate) : existing.hireDate;
  const effectiveTermination =
    input.terminationDate === undefined
      ? existing.terminationDate
      : input.terminationDate
        ? dateOnlyToUtcDate(input.terminationDate)
        : null;
  if (effectiveTermination && effectiveTermination.getTime() < effectiveHire.getTime()) {
    throw new HttpError(422, 'INVALID_DATE_RANGE');
  }
  if (input.baseSalaryNio !== undefined && !roundHalfUp(input.baseSalaryNio).gt(0)) {
    throw new HttpError(422, 'INVALID_SALARY');
  }
  const effectiveHireDateString = input.hireDate ?? formatDateOnly(existing.hireDate);
  const validatedDetails = validatePersonalDetails(
    {
      birthDate: input.birthDate !== undefined ? input.birthDate : existing.birthDate ? formatDateOnly(existing.birthDate) : null,
      gender: input.gender !== undefined ? input.gender : existing.gender,
      maritalStatus: input.maritalStatus !== undefined ? input.maritalStatus : existing.maritalStatus,
      nationality: input.nationality !== undefined ? input.nationality : existing.nationality,
      address: input.address !== undefined ? input.address : existing.address,
      mobilePhone: input.mobilePhone !== undefined ? input.mobilePhone : existing.mobilePhone,
      homePhone: input.homePhone !== undefined ? input.homePhone : existing.homePhone,
      jobTitle: input.jobTitle !== undefined ? input.jobTitle : existing.jobTitle,
      emergencyContactName: input.emergencyContactName !== undefined ? input.emergencyContactName : existing.emergencyContactName,
      emergencyContactRelationship:
        input.emergencyContactRelationship !== undefined ? input.emergencyContactRelationship : existing.emergencyContactRelationship,
      emergencyContactPhone: input.emergencyContactPhone !== undefined ? input.emergencyContactPhone : existing.emergencyContactPhone,
      dependentsCount: input.dependentsCount !== undefined ? input.dependentsCount : existing.dependentsCount,
    },
    effectiveHireDateString,
  );
  try {
    return await prisma.$transaction(async (tx) => {
      const updated = await tx.employeeProfile.update({
        where: { id },
        data: {
          ...(input.nationalId !== undefined ? { nationalId: input.nationalId } : {}),
          ...(input.inssNumber !== undefined ? { inssNumber: input.inssNumber?.trim() || null } : {}),
          ...(input.birthDate !== undefined ? { birthDate: validatedDetails.birthDate } : {}),
          ...(input.gender !== undefined ? { gender: validatedDetails.gender } : {}),
          ...(input.maritalStatus !== undefined ? { maritalStatus: validatedDetails.maritalStatus } : {}),
          ...(input.nationality !== undefined ? { nationality: validatedDetails.nationality } : {}),
          ...(input.address !== undefined ? { address: validatedDetails.address } : {}),
          ...(input.mobilePhone !== undefined ? { mobilePhone: validatedDetails.mobilePhone } : {}),
          ...(input.homePhone !== undefined ? { homePhone: validatedDetails.homePhone } : {}),
          ...(input.jobTitle !== undefined ? { jobTitle: validatedDetails.jobTitle } : {}),
          ...(input.emergencyContactName !== undefined ? { emergencyContactName: validatedDetails.emergencyContactName } : {}),
          ...(input.emergencyContactRelationship !== undefined
            ? { emergencyContactRelationship: validatedDetails.emergencyContactRelationship }
            : {}),
          ...(input.emergencyContactPhone !== undefined ? { emergencyContactPhone: validatedDetails.emergencyContactPhone } : {}),
          ...(input.dependentsCount !== undefined ? { dependentsCount: validatedDetails.dependentsCount } : {}),
          ...(input.hireDate !== undefined ? { hireDate: dateOnlyToUtcDate(input.hireDate) } : {}),
          ...(input.baseSalaryNio !== undefined ? { baseSalaryNio: roundHalfUp(input.baseSalaryNio).toFixed(2) } : {}),
          ...(input.isCourier !== undefined ? { isCourier: input.isCourier } : {}),
          ...(input.vehiclePlate !== undefined ? { vehiclePlate: input.vehiclePlate?.trim() || null } : {}),
          ...(input.outsideGeofenceOk !== undefined ? { outsideGeofenceOk: input.outsideGeofenceOk } : {}),
          ...(input.terminationDate !== undefined
            ? { terminationDate: input.terminationDate ? dateOnlyToUtcDate(input.terminationDate) : null }
            : {}),
        },
        include: employeeInclude,
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'EmployeeProfile',
        entityId: id,
        metadata: {
          changes: Object.keys(input),
          before: {
            nationalId: existing.nationalId,
            inssNumber: existing.inssNumber,
            birthDate: existing.birthDate ? formatDateOnly(existing.birthDate) : null,
            gender: existing.gender,
            maritalStatus: existing.maritalStatus,
            nationality: existing.nationality,
            address: existing.address,
            mobilePhone: existing.mobilePhone,
            homePhone: existing.homePhone,
            jobTitle: existing.jobTitle,
            emergencyContactName: existing.emergencyContactName,
            emergencyContactRelationship: existing.emergencyContactRelationship,
            emergencyContactPhone: existing.emergencyContactPhone,
            dependentsCount: existing.dependentsCount,
            hireDate: formatDateOnly(existing.hireDate),
            terminationDate: existing.terminationDate ? formatDateOnly(existing.terminationDate) : null,
            baseSalaryNio: existing.baseSalaryNio.toFixed(2),
            isCourier: existing.isCourier,
            vehiclePlate: existing.vehiclePlate,
            outsideGeofenceOk: existing.outsideGeofenceOk,
          },
          after: {
            nationalId: updated.nationalId,
            inssNumber: updated.inssNumber,
            birthDate: updated.birthDate ? formatDateOnly(updated.birthDate) : null,
            gender: updated.gender,
            maritalStatus: updated.maritalStatus,
            nationality: updated.nationality,
            address: updated.address,
            mobilePhone: updated.mobilePhone,
            homePhone: updated.homePhone,
            jobTitle: updated.jobTitle,
            emergencyContactName: updated.emergencyContactName,
            emergencyContactRelationship: updated.emergencyContactRelationship,
            emergencyContactPhone: updated.emergencyContactPhone,
            dependentsCount: updated.dependentsCount,
            hireDate: formatDateOnly(updated.hireDate),
            terminationDate: updated.terminationDate ? formatDateOnly(updated.terminationDate) : null,
            baseSalaryNio: updated.baseSalaryNio.toFixed(2),
            isCourier: updated.isCourier,
            vehiclePlate: updated.vehiclePlate,
            outsideGeofenceOk: updated.outsideGeofenceOk,
          },
        },
        ipAddress,
      });
      return updated;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new HttpError(409, 'EMPLOYEE_CONFLICT');
    }
    throw error;
  }
}

export interface AttendanceInput {
  idempotencyKey: string;
  type: AttendanceType;
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  clientRecordedAt?: string | null;
  isOfflineSync?: boolean;
}

type AttendanceWithEmployee = Prisma.AttendanceRecordGetPayload<{
  include: { employee: { include: { user: { select: { fullName: true } } } } };
}>;

export function serializeAttendance(record: AttendanceWithEmployee) {
  return {
    id: record.id,
    employeeId: record.employeeId,
    employeeName: record.employee.user.fullName,
    branchId: record.branchId,
    type: record.type,
    clientRecordedAt: record.clientRecordedAt ? record.clientRecordedAt.toISOString() : null,
    recordedAt: record.recordedAt.toISOString(),
    isOfflineSync: record.isOfflineSync,
    latitude: record.latitude.toFixed(7),
    longitude: record.longitude.toFixed(7),
    accuracyMeters: record.accuracyMeters.toFixed(2),
    distanceMeters: record.distanceMeters.toFixed(2),
    outOfGeofenceFlag: record.outOfGeofenceFlag,
    lowAccuracyFlag: record.lowAccuracyFlag,
  };
}

const attendanceInclude = { employee: { include: { user: { select: { fullName: true } } } } } satisfies Prisma.AttendanceRecordInclude;

export async function recordAttendance(
  prisma: PrismaClient,
  input: AttendanceInput,
  actor: AuthContext,
  userAgent: string | null,
  ipAddress: string | null,
) {
  if (!actor.employeeId) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
  const existing = await prisma.attendanceRecord.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: attendanceInclude });
  if (existing) {
    if (existing.employeeId !== actor.employeeId) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT');
    return { record: existing, replayed: true };
  }
  const employee = await prisma.employeeProfile.findUnique({ where: { id: actor.employeeId }, include: { branch: true } });
  if (!employee) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
  let clientRecordedAt: Date | null = null;
  if (input.clientRecordedAt) {
    const parsed = new Date(input.clientRecordedAt);
    if (Number.isNaN(parsed.getTime())) throw new HttpError(422, 'INVALID_CLIENT_DATE');
    clientRecordedAt = parsed;
  }
  const hasAccuracy = input.accuracyMeters !== null && input.accuracyMeters !== undefined;
  const accuracy = hasAccuracy ? roundHalfUp(input.accuracyMeters as number) : toDecimal(0);
  const lowAccuracyFlag = !hasAccuracy || accuracy.gt(150);
  const rawDistance = haversineDistanceMeters(
    Number(employee.branch.latitude),
    Number(employee.branch.longitude),
    input.latitude,
    input.longitude,
  );
  const distance = roundHalfUp(rawDistance);
  const outOfGeofenceFlag = distance.gt(employee.branch.geofenceRadiusM);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const record = await tx.attendanceRecord.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          employeeId: employee.id,
          branchId: employee.branchId,
          type: input.type,
          clientRecordedAt,
          isOfflineSync: Boolean(input.isOfflineSync),
          latitude: input.latitude.toFixed(7),
          longitude: input.longitude.toFixed(7),
          accuracyMeters: accuracy.toFixed(2),
          distanceMeters: distance.toFixed(2),
          outOfGeofenceFlag,
          lowAccuracyFlag,
          userAgent: userAgent ? userAgent.slice(0, 300) : null,
        },
        include: attendanceInclude,
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'ATTENDANCE_RECORDED',
        entityType: 'AttendanceRecord',
        entityId: record.id,
        metadata: { branchId: record.branchId, distanceMeters: distance.toFixed(2), outOfGeofenceFlag, lowAccuracyFlag, isOfflineSync: record.isOfflineSync },
        ipAddress,
      });
      return record;
    });
    return { record: created, replayed: false };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const concurrent = await prisma.attendanceRecord.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: attendanceInclude });
      if (concurrent && concurrent.employeeId === actor.employeeId) return { record: concurrent, replayed: true };
      throw new HttpError(409, 'IDEMPOTENCY_CONFLICT');
    }
    throw error;
  }
}

export async function listAttendance(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; employeeId?: string; from?: string; to?: string; limit: number },
) {
  const isSupervisor = actor.role === 'ADMIN' || actor.role === 'CONTADOR';
  if (query.branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(query.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  if (query.from && !isDateOnlyString(query.from)) throw new HttpError(422, 'INVALID_DATE');
  if (query.to && !isDateOnlyString(query.to)) throw new HttpError(422, 'INVALID_DATE');
  let where: Prisma.AttendanceRecordWhereInput = {};
  if (isSupervisor) {
    if (query.branchId) where.branchId = query.branchId;
    else if (actor.role !== 'ADMIN') where.branchId = { in: actor.branchIds };
    if (query.employeeId) where.employeeId = query.employeeId;
  } else {
    if (!actor.employeeId) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
    where.employeeId = actor.employeeId;
  }
  if (query.from || query.to) {
    where.recordedAt = {
      ...(query.from ? { gte: dateOnlyToUtcDate(query.from) } : {}),
      ...(query.to ? { lte: new Date(dateOnlyToUtcDate(query.to).getTime() + DAY_MS - 1) } : {}),
    };
  }
  const records = await prisma.attendanceRecord.findMany({
    where,
    include: attendanceInclude,
    orderBy: [{ recordedAt: 'desc' }],
    take: query.limit,
  });
  return records.map(serializeAttendance);
}

export async function correctAttendance(
  prisma: PrismaClient,
  id: string,
  input: { reason: string; type?: AttendanceType; clientRecordedAt?: string | null },
  actor: AuthContext,
  ipAddress: string | null,
) {
  const existing = await prisma.attendanceRecord.findUnique({ where: { id } });
  if (!existing) throw new HttpError(404, 'ATTENDANCE_NOT_FOUND');
  let clientRecordedAt: Date | null | undefined;
  if (input.clientRecordedAt !== undefined) {
    if (input.clientRecordedAt === null) clientRecordedAt = null;
    else {
      const parsed = new Date(input.clientRecordedAt);
      if (Number.isNaN(parsed.getTime())) throw new HttpError(422, 'INVALID_CLIENT_DATE');
      clientRecordedAt = parsed;
    }
  }
  return prisma.$transaction(async (tx) => {
    const updated = await tx.attendanceRecord.update({
      where: { id },
      data: {
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(clientRecordedAt !== undefined ? { clientRecordedAt } : {}),
      },
      include: attendanceInclude,
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'ATTENDANCE_CORRECTED',
      entityType: 'AttendanceRecord',
      entityId: id,
      metadata: {
        reason: input.reason,
        before: { type: existing.type, clientRecordedAt: existing.clientRecordedAt?.toISOString() ?? null },
        after: { type: updated.type, clientRecordedAt: updated.clientRecordedAt?.toISOString() ?? null },
      },
      ipAddress,
    });
    return updated;
  });
}

export interface LeaveRequestInput {
  type: LeaveType;
  startDate: string;
  endDate: string;
  reason: string;
}

type LeaveWithEmployee = Prisma.LeaveRequestGetPayload<{
  include: { employee: { include: { user: { select: { fullName: true } } } } };
}>;

const leaveInclude = { employee: { include: { user: { select: { fullName: true } } } } } satisfies Prisma.LeaveRequestInclude;

export function serializeLeaveRequest(leave: LeaveWithEmployee) {
  return {
    id: leave.id,
    employeeId: leave.employeeId,
    employeeName: leave.employee.user.fullName,
    type: leave.type,
    startDate: formatDateOnly(leave.startDate),
    endDate: formatDateOnly(leave.endDate),
    daysCount: leave.daysCount.toFixed(2),
    reason: leave.reason,
    status: leave.status,
    approvedById: leave.approvedById,
    createdAt: leave.createdAt.toISOString(),
  };
}

export async function createLeaveRequest(prisma: PrismaClient, input: LeaveRequestInput, actor: AuthContext, ipAddress: string | null) {
  if (!actor.employeeId) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
  if (!isDateOnlyString(input.startDate) || !isDateOnlyString(input.endDate)) throw new HttpError(422, 'INVALID_DATE');
  const start = dateOnlyToUtcDate(input.startDate);
  const end = dateOnlyToUtcDate(input.endDate);
  if (end.getTime() < start.getTime()) throw new HttpError(422, 'INVALID_DATE_RANGE');
  const days = Math.floor((end.getTime() - start.getTime()) / DAY_MS) + 1;
  const employee = await prisma.employeeProfile.findUnique({ where: { id: actor.employeeId } });
  if (!employee) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
  if (input.type === 'VACATION') {
    const balance = calculateVacationBalance({
      hireDate: formatDateOnly(employee.hireDate),
      asOfDate: input.startDate,
      vacationDaysTaken: employee.vacationDaysTaken.toFixed(2),
    });
    if (toDecimal(balance.balanceDays).lt(days)) throw new HttpError(422, 'INSUFFICIENT_VACATION_BALANCE');
  }
  const leave = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`employee-leave:${employee.id}`}))::text AS lock`;
    const overlap = await tx.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: end },
        endDate: { gte: start },
      },
      select: { id: true },
    });
    if (overlap) throw new HttpError(422, 'LEAVE_DATE_OVERLAP');
    if (input.type === 'VACATION') {
      const fresh = await tx.employeeProfile.findUnique({ where: { id: employee.id } });
      if (!fresh) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
      const pending = await tx.leaveRequest.aggregate({
        where: { employeeId: employee.id, type: 'VACATION', status: 'PENDING', startDate: { gte: start } },
        _sum: { daysCount: true },
      });
      const balance = calculateVacationBalance({
        hireDate: formatDateOnly(fresh.hireDate),
        asOfDate: input.startDate,
        vacationDaysTaken: fresh.vacationDaysTaken.toFixed(2),
      });
      const available = toDecimal(balance.balanceDays).minus(pending._sum.daysCount?.toString() ?? '0');
      if (available.lt(days)) throw new HttpError(422, 'INSUFFICIENT_VACATION_BALANCE');
    }
    const created = await tx.leaveRequest.create({
      data: {
        employeeId: employee.id,
        type: input.type,
        startDate: start,
        endDate: end,
        daysCount: toDecimal(days).toFixed(2),
        reason: input.reason,
        status: 'PENDING',
      },
      include: leaveInclude,
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'LEAVE_REQUEST_CREATED',
      entityType: 'LeaveRequest',
      entityId: created.id,
      metadata: { employeeId: employee.id, type: input.type, daysCount: created.daysCount.toFixed(2) },
      ipAddress,
    });
    return created;
  });
  return leave;
}

export async function listLeaveRequests(
  prisma: PrismaClient,
  actor: AuthContext,
  query: { branchId?: string; employeeId?: string; status?: 'PENDING' | 'APPROVED' | 'REJECTED'; limit: number },
) {
  if (query.branchId && actor.role !== 'ADMIN' && !actor.branchIds.includes(query.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const isSupervisor = actor.role === 'ADMIN' || actor.role === 'CONTADOR';
  const where: Prisma.LeaveRequestWhereInput = {};
  if (isSupervisor) {
    if (query.branchId) where.employee = { branchId: query.branchId };
    else if (actor.role !== 'ADMIN') where.employee = { branchId: { in: actor.branchIds } };
    if (query.employeeId) where.employeeId = query.employeeId;
  } else {
    if (!actor.employeeId) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
    where.employeeId = actor.employeeId;
  }
  if (query.status) where.status = query.status;
  const leaves = await prisma.leaveRequest.findMany({
    where,
    include: leaveInclude,
    orderBy: [{ createdAt: 'desc' }],
    take: query.limit,
  });
  return leaves.map(serializeLeaveRequest);
}

export async function resolveLeaveRequest(
  prisma: PrismaClient,
  id: string,
  decision: 'APPROVED' | 'REJECTED',
  actor: AuthContext,
  ipAddress: string | null,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`leave-request:${id}`}))::text AS lock`;
    const leave = await tx.leaveRequest.findUnique({ where: { id }, include: leaveInclude });
    if (!leave) throw new HttpError(404, 'LEAVE_REQUEST_NOT_FOUND');
    if (leave.status !== 'PENDING') throw new HttpError(409, 'LEAVE_REQUEST_ALREADY_RESOLVED');
    if (decision === 'APPROVED') {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`employee-leave:${leave.employeeId}`}))::text AS lock`;
      if (leave.type === 'VACATION') {
        const employee = await tx.employeeProfile.findUnique({ where: { id: leave.employeeId } });
        if (!employee) throw new HttpError(422, 'EMPLOYEE_PROFILE_REQUIRED');
        const balance = calculateVacationBalance({
          hireDate: formatDateOnly(employee.hireDate),
          asOfDate: formatDateOnly(leave.startDate),
          vacationDaysTaken: employee.vacationDaysTaken.toFixed(2),
        });
        if (toDecimal(balance.balanceDays).lt(leave.daysCount.toString())) {
          throw new HttpError(422, 'INSUFFICIENT_VACATION_BALANCE');
        }
        await tx.employeeProfile.update({
          where: { id: leave.employeeId },
          data: { vacationDaysTaken: { increment: leave.daysCount } },
        });
      }
    }
    const updated = await tx.leaveRequest.update({
      where: { id },
      data: { status: decision, approvedById: actor.userId },
      include: leaveInclude,
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: decision === 'APPROVED' ? 'LEAVE_REQUEST_APPROVED' : 'LEAVE_REQUEST_REJECTED',
      entityType: 'LeaveRequest',
      entityId: id,
      metadata: { employeeId: leave.employeeId, type: leave.type, daysCount: leave.daysCount.toFixed(2) },
      ipAddress,
    });
    return updated;
  });
}

export async function benefitsPreview(
  prisma: PrismaClient,
  employeeId: string,
  asOfInput: string | undefined,
  actor: AuthContext,
) {
  const employee = await prisma.employeeProfile.findUnique({ where: { id: employeeId }, include: employeeInclude });
  if (!employee) throw new HttpError(404, 'EMPLOYEE_NOT_FOUND');
  const isSupervisor = actor.role === 'ADMIN' || actor.role === 'CONTADOR';
  if (!isSupervisor) {
    if (actor.employeeId !== employeeId) throw new HttpError(403, 'FORBIDDEN');
  } else if (actor.role === 'CONTADOR' && !actor.branchIds.includes(employee.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const asOfDate = asOfInput ?? nicaraguaToday();
  if (!isDateOnlyString(asOfDate)) throw new HttpError(422, 'INVALID_DATE');
  const config = await prisma.payrollConfig.findFirst({
    where: { isActive: true },
    orderBy: { effectiveFrom: 'desc' },
  });
  if (!config) throw new HttpError(422, 'PAYROLL_CONFIG_MISSING');
  const salary = employee.baseSalaryNio.toFixed(2);
  const hireDate = formatDateOnly(employee.hireDate);
  const vacationBalance = calculateVacationBalance({
    hireDate,
    asOfDate,
    vacationDaysTaken: employee.vacationDaysTaken.toFixed(2),
  });
  const severance = calculateSeverance({ hireDate, asOfDate, monthlySalaryNio: salary });
  const aguinaldo = calculateAguinaldoAccrued({ monthlySalaryNio: salary, asOfDate });
  const inss = calculateInss({ grossNio: salary, config });
  const irMonthly = calculateIrMonthly({ grossNio: salary, config });
  const netNio = roundHalfUp(toDecimal(salary).minus(inss.employeeNio).minus(irMonthly)).toFixed(2);
  return {
    employeeId: employee.id,
    employee: serializeEmployee(employee),
    asOfDate,
    monthlySalaryNio: salary,
    configEffectiveFrom: formatDateOnly(config.effectiveFrom),
    vacationBalance,
    severance,
    aguinaldo,
    inss,
    ir: {
      monthlyRetentionNio: irMonthly,
      netNio,
    },
  };
}

export type { UserRole };
