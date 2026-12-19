import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  listCashOverages,
  resolveCashOverage,
  serializeCashOverage,
} from '../services/cash-overage.service.js';

const listSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(['PENDING_REVIEW', 'RECLASSIFIED', 'RECOGNIZED_AS_INCOME']).optional(),
  })
  .strict();

const resolveSchema = z
  .object({
    resolution: z.enum(['RECLASSIFIED', 'RECOGNIZED_AS_INCOME']),
    targetAccountCode: z.string().trim().min(1).max(20).nullish(),
    reason: z.string().trim().min(5).max(300),
  })
  .strict()
  .refine((value) => value.resolution !== 'RECLASSIFIED' || Boolean(value.targetAccountCode?.trim()), {
    message: 'targetAccountCode is required for RECLASSIFIED',
  });

export function createCashOverageRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''), requireRole('ADMIN', 'CONTADOR'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = listSchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const overages = await listCashOverages(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ overages });
    }),
  );

  router.post(
    '/:id/resolve',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(resolveSchema, req.body);
      const updated = await resolveCashOverage(
        deps.prisma,
        req.params.id,
        input,
        req.auth,
        req.ip ?? null,
        deps.overageIncomeHoldDays,
      );
      res.status(200).json({ overage: serializeCashOverage(updated) });
    }),
  );

  return router;
}
