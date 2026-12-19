import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { publicReceipt, publicTracking } from '../services/public.service.js';

export function createPublicRouter(deps: AppLocals): Router {
  const router = Router();

  router.get(
    '/tracking/:code',
    asyncHandler(async (req, res) => {
      const report = await publicTracking(deps.prisma, req.params.code);
      res.status(200).json(report);
    }),
  );

  router.get(
    '/receipts/:token',
    asyncHandler(async (req, res) => {
      const result = await publicReceipt(deps.prisma, req.params.token);
      res.status(200).json(result);
    }),
  );

  return router;
}
