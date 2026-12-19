import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  listExchangeRates,
  resolveExchangeRate,
  serializeExchangeRate,
  upsertExchangeRate,
} from '../services/exchange-rate.service.js';
import { isDateOnlyString } from '../utils/accounting-date.js';

const rateField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0*[1-9]\d*)(?:\.\d{1,4})?$/));

const createSchema = z.object({
  rateDate: z.string().refine(isDateOnlyString),
  officialRate: rateField,
  buyRate: rateField,
  sellRate: rateField,
  source: z.string().trim().min(1).max(40).optional(),
});

export function createExchangeRateRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/today',
    asyncHandler(async (_req, res) => {
      const resolved = await resolveExchangeRate(deps.prisma);
      res.status(200).json({
        exchangeRate: serializeExchangeRate(resolved.exchangeRate),
        rateStaleAlert: resolved.rateStaleAlert,
      });
    }),
  );

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (_req, res) => {
      const rows = await listExchangeRates(deps.prisma);
      res.status(200).json({ exchangeRates: rows.map(serializeExchangeRate) });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      const result = await upsertExchangeRate(deps.prisma, input, req.auth.userId, req.ip);
      res.status(result.created ? 201 : 200).json({
        exchangeRate: serializeExchangeRate(result.exchangeRate),
      });
    }),
  );

  return router;
}
