import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import { importCargotrackCsv } from '../services/cargotrack-import.service.js';

const importSchema = z
  .object({
    csv: z.string().min(1).max(5_000_000),
    branchId: z.string().trim().min(1).max(64).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

export function createCargotrackImportRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/import-cargotrack',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(importSchema, req.body);
      if (input.branchId) assertBranchAccess(req.auth, input.branchId);
      const result = await importCargotrackCsv(
        deps.prisma,
        input,
        {
          userId: req.auth.userId,
          branchId: req.auth.branchId,
          role: req.auth.role,
          branchIds: req.auth.branchIds,
        },
        req.ip,
      );
      res.status(200).json(result);
    }),
  );

  return router;
}
