import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import { syncShipmentWithCargoTrack } from '../services/cargotrack-sync.service.js';
import { getShipment, serializeShipment } from '../services/shipment.service.js';

const syncBodySchema = z
  .object({
    shipmentId: z.string().trim().min(1).max(64),
    reference: z.string().trim().min(2).max(80).nullable().optional(),
    className: z.enum(['tracking', 'order', 'warehouse']).optional(),
  })
  .strict();

export function createCargoTrackSyncRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/sync',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(syncBodySchema, req.body);
      const existing = await getShipment(deps.prisma, input.shipmentId);
      assertBranchAccess(req.auth, existing.branchId);
      const config = deps.cargotrack ?? {
        baseUrl: 'https://gc.cargotrack.net/appl2.0/auto/api.asp',
        apiKey: '',
        allowScrapeFallback: false,
        nodeEnv: 'production',
      };
      const result = await syncShipmentWithCargoTrack(deps.prisma, input.shipmentId, {
        config,
        fetchImpl: deps.cargotrackFetch,
        reference: input.reference ?? null,
        className: input.className,
        actor: { userId: req.auth.userId, ipAddress: req.ip },
      });
      res.status(200).json({
        synced: result.synced,
        pendingValidation: result.pendingValidation,
        ...(result.error ? { error: result.error } : {}),
        shipment: serializeShipment(result.shipment),
      });
    }),
  );

  return router;
}
