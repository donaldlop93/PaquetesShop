import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getCashierDashboard } from '../services/reports.service.js';

const querySchema = z.object({ branchId: z.string().trim().min(1).max(64).optional() }).strict();

export function createDashboardRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/cashier',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getCashierDashboard(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  return router;
}
