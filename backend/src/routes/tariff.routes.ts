import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { asyncHandler } from '../http/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export function createTariffRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (_req, res) => {
      const tariffs = await deps.prisma.tariff.findMany({
        where: { isActive: true },
        orderBy: { code: 'asc' },
      });
      res.status(200).json({
        tariffs: tariffs.map((tariff) => ({
          id: tariff.id,
          code: tariff.code,
          name: tariff.name,
          modality: tariff.modality,
          currency: tariff.currency,
          ratePerLb: tariff.ratePerLb.toFixed(4),
          taxRate: tariff.taxRate.toFixed(4),
          specialArticleFee: tariff.specialArticleFee.toFixed(2),
          isTaxable: tariff.isTaxable,
          isActive: tariff.isActive,
        })),
      });
    }),
  );

  return router;
}
