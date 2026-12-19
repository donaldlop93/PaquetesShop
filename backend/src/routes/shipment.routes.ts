import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { quoteShipment } from '../services/pricing.service.js';

const decimalField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(
      z.string().regex(
        new RegExp(`^(?:0*[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`),
      ),
    );

const quoteSchema = z
  .object({
    tariffId: z.string().trim().min(1).max(64),
    weightLb: decimalField(4),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    isSpecialArticle: z.boolean().optional(),
  })
  .strict();

export function createShipmentRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/quote',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(quoteSchema, req.body);
      const quote = await quoteShipment(deps.prisma, {
        tariffId: input.tariffId,
        weightLb: input.weightLb,
        customerId: input.customerId ?? null,
        isSpecialArticle: input.isSpecialArticle ?? false,
      });
      res.status(200).json({ quote });
    }),
  );

  return router;
}
