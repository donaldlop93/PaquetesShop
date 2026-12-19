import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import {
  benefitsPreview,
  correctAttendance,
  createEmployee,
  createLeaveRequest,
  listAttendance,
  listEmployees,
  listLeaveRequests,
  recordAttendance,
  resolveLeaveRequest,
  serializeAttendance,
  serializeEmployee,
  serializeLeaveRequest,
  updateEmployee,
} from '../services/hr.service.js';
import { isDateOnlyString } from '../utils/accounting-date.js';
import { toDecimal } from '../utils/decimal.js';

const attendanceTypeSchema = z.enum(['CHECK_IN', 'LUNCH_OUT', 'LUNCH_IN', 'CHECK_OUT']);
const moneyPositive = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/))
  .refine((value) => toDecimal(value).gt(0), 'amount must be positive');
const dateField = z.string().trim().refine(isDateOnlyString, 'invalid date');

const attendanceCreateSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    type: attendanceTypeSchema,
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    accuracyMeters: z.number().finite().min(0).nullable().optional(),
    clientRecordedAt: z.string().datetime({ offset: true }).nullable().optional(),
    isOfflineSync: z.boolean().optional(),
  })
  .strict();

const attendanceCorrectSchema = z
  .object({
    reason: z.string().trim().min(5).max(300),
    type: attendanceTypeSchema.optional(),
    clientRecordedAt: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine((value) => value.type !== undefined || value.clientRecordedAt !== undefined, {
    message: 'type or clientRecordedAt is required',
  });

const attendanceListSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    employeeId: z.string().trim().min(1).max(64).optional(),
    from: dateField.optional(),
    to: dateField.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

const leaveCreateSchema = z
  .object({
    type: z.enum(['VACATION', 'SICK', 'UNPAID', 'MATERNITY']),
    startDate: dateField,
    endDate: dateField,
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

const leaveListSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    employeeId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

const leaveApproveSchema = z.object({ decision: z.enum(['APPROVED', 'REJECTED']) }).strict();

const personalText = z.string().trim().max(120).nullish();
const genderField = z.enum(['M', 'F']).nullish();
const maritalStatusField = z.enum(['SOLTERO', 'CASADO', 'UNION_DE_HECHO', 'DIVORCIADO', 'VIUDO']).nullish();
const personalLongText = z.string().trim().max(300).nullish();
const personalPhone = z.string().trim().max(30).nullish();
const dependentsField = z.number().int().min(0).max(30).nullish();

const employeeCreateSchema = z
  .object({
    userId: z.string().trim().min(1).max(64),
    branchId: z.string().trim().min(1).max(64),
    nationalId: z.string().trim().min(3).max(40),
    inssNumber: z.string().trim().max(40).nullish(),
    birthDate: dateField.nullable().optional(),
    gender: genderField,
    maritalStatus: maritalStatusField,
    nationality: personalText,
    address: personalLongText,
    mobilePhone: personalPhone,
    homePhone: personalPhone,
    jobTitle: personalText,
    emergencyContactName: personalText,
    emergencyContactRelationship: personalText,
    emergencyContactPhone: personalPhone,
    dependentsCount: dependentsField,
    hireDate: dateField,
    baseSalaryNio: moneyPositive,
    isCourier: z.boolean().optional(),
    vehiclePlate: z.string().trim().max(20).nullish(),
    outsideGeofenceOk: z.boolean().optional(),
  })
  .strict();

const employeeUpdateSchema = z
  .object({
    nationalId: z.string().trim().min(3).max(40).optional(),
    inssNumber: z.string().trim().max(40).nullish(),
    birthDate: dateField.nullable().optional(),
    gender: genderField,
    maritalStatus: maritalStatusField,
    nationality: personalText,
    address: personalLongText,
    mobilePhone: personalPhone,
    homePhone: personalPhone,
    jobTitle: personalText,
    emergencyContactName: personalText,
    emergencyContactRelationship: personalText,
    emergencyContactPhone: personalPhone,
    dependentsCount: dependentsField,
    hireDate: dateField.optional(),
    baseSalaryNio: moneyPositive.optional(),
    isCourier: z.boolean().optional(),
    vehiclePlate: z.string().trim().max(20).nullish(),
    outsideGeofenceOk: z.boolean().optional(),
    terminationDate: dateField.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

export function createHrRouter(deps: AppLocals): Router {
  const router = Router();
  const auth = requireAuth(deps.prisma, deps.jwtSecret ?? '');
  router.use(auth);

  router.post(
    '/attendance',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(attendanceCreateSchema, req.body);
      const result = await recordAttendance(
        deps.prisma,
        input,
        req.auth,
        req.header('user-agent') ?? null,
        req.ip ?? null,
      );
      const record = { ...serializeAttendance(result.record), replayed: result.replayed };
      res.status(result.replayed ? 200 : 201).json({ record });
    }),
  );

  router.get(
    '/attendance',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = attendanceListSchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const records = await listAttendance(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ records });
    }),
  );

  router.post(
    '/attendance/:id/correct',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(attendanceCorrectSchema, req.body);
      const updated = await correctAttendance(deps.prisma, req.params.id, input, req.auth, req.ip ?? null);
      res.status(200).json({ record: serializeAttendance(updated) });
    }),
  );

  router.post(
    '/leave-requests',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(leaveCreateSchema, req.body);
      const leave = await createLeaveRequest(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(201).json({ leaveRequest: serializeLeaveRequest(leave) });
    }),
  );

  router.get(
    '/leave-requests',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = leaveListSchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const leaves = await listLeaveRequests(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ leaveRequests: leaves });
    }),
  );

  router.post(
    '/leave-requests/:id/approve',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(leaveApproveSchema, req.body);
      const updated = await resolveLeaveRequest(
        deps.prisma,
        req.params.id,
        input.decision,
        req.auth,
        req.ip ?? null,
      );
      res.status(200).json({ leaveRequest: serializeLeaveRequest(updated) });
    }),
  );

  router.get(
    '/employees',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = z
        .object({ branchId: z.string().trim().min(1).max(64).optional() })
        .strict()
        .safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      if (parsed.data.branchId) assertBranchAccess(req.auth, parsed.data.branchId);
      const employees = await listEmployees(deps.prisma, req.auth, parsed.data.branchId);
      res.status(200).json({ employees });
    }),
  );

  router.post(
    '/employees',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(employeeCreateSchema, req.body);
      const employee = await createEmployee(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(201).json({ employee: serializeEmployee(employee) });
    }),
  );

  router.patch(
    '/employees/:id',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(employeeUpdateSchema, req.body);
      const employee = await updateEmployee(deps.prisma, req.params.id, input, req.auth, req.ip ?? null);
      res.status(200).json({ employee: serializeEmployee(employee) });
    }),
  );

  router.get(
    '/employees/:id/benefits-preview',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const asOfRaw = typeof req.query.asOfDate === 'string' ? req.query.asOfDate : undefined;
      const preview = await benefitsPreview(deps.prisma, req.params.id, asOfRaw, req.auth);
      res.status(200).json({ preview });
    }),
  );

  return router;
}
