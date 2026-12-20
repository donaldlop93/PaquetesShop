import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createPayrollRun,
  getPayrollRun,
  listPayrollRuns,
  serializePayrollRun,
} from '../services/payroll.service.js';
import { toDecimal } from '../utils/decimal.js';

const money = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/));
const moneyPositive = money.refine((value) => toDecimal(value).gt(0), 'amount must be positive');

const adjustmentSchema = z.object({
  employeeId: z.string().trim().min(1),
  amountNio: money,
});
const positiveAdjustmentSchema = z.object({
  employeeId: z.string().trim().min(1),
  amountNio: moneyPositive,
});

const createPayrollRunSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    periodCode: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    commissions: z.array(adjustmentSchema).max(500).optional(),
    otherDeductions: z.array(positiveAdjustmentSchema).max(500).optional(),
  })
  .strict();

const listPayrollRunsSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    periodCode: z.string().trim().min(1).max(7).optional(),
  })
  .strict();

export function createPayrollRunRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listPayrollRunsSchema, req.query);
      const runs = await listPayrollRuns(deps.prisma, req.auth, query);
      res.status(200).json({ runs });
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const run = await getPayrollRun(deps.prisma, req.auth, req.params.id);
      res.status(200).json({ run });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createPayrollRunSchema, req.body);
      const result = await createPayrollRun(deps.prisma, req.auth, input);
      res.status(201).json({ run: serializePayrollRun(result.run), replayed: result.replayed });
    }),
  );

  return router;
}
