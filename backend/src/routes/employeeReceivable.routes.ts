import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  listEmployeeReceivables,
  serializeEmployeeReceivable,
  settleEmployeeReceivable,
} from '../services/employee-receivable.service.js';

const listSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(['OPEN', 'SETTLED']).optional(),
    employeeId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const settleSchema = z
  .object({
    method: z.enum(['CASH_REPLENISHMENT', 'BANK_TRANSFER']),
    cashSessionId: z.string().trim().min(1).max(64).nullish(),
  })
  .strict();

export function createEmployeeReceivableRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''), requireRole('ADMIN', 'CONTADOR'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = listSchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const receivables = await listEmployeeReceivables(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ receivables });
    }),
  );

  router.post(
    '/:id/settle',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(settleSchema, req.body);
      const updated = await settleEmployeeReceivable(
        deps.prisma,
        req.params.id,
        input,
        req.auth,
        req.ip ?? null,
      );
      res.status(200).json({ receivable: serializeEmployeeReceivable(updated) });
    }),
  );

  return router;
}
