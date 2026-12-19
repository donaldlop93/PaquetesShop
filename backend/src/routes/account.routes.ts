import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { asyncHandler } from '../http/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export function createAccountRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));
  router.use(requireRole('ADMIN', 'CONTADOR'));

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const accounts = await deps.prisma.account.findMany({
        orderBy: { code: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          parentCode: true,
          isPostable: true,
          isActive: true,
        },
      });
      res.status(200).json({ accounts });
    }),
  );

  return router;
}
