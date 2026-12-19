import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDeliveryRun, serializeDeliveryStop } from '../services/delivery-run.service.js';
import { completeDeliveryStop } from '../services/delivery-stop.service.js';
import { deliveryStopCompleteSchema } from './deliveryRun.routes.js';

export function createDeliveryStopRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.patch(
    '/:id/complete',
    requireRole('ADMIN', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(deliveryStopCompleteSchema, req.body);
      const result = await completeDeliveryStop(deps.prisma, req.params.id, input, {
        userId: req.auth.userId,
        role: req.auth.role,
        employeeId: req.auth.employeeId,
        ipAddress: req.ip,
      });
      const run = await getDeliveryRun(deps.prisma, result.runId);
      const stop = run.stops.find((item) => item.id === result.stopId);
      if (!stop) throw new HttpError(404, 'DELIVERY_STOP_NOT_FOUND');
      const serialized = serializeDeliveryStop(stop);
      if (result.conflict) {
        res.status(409).json({ error: 'SYNC_CONFLICT', stop: serialized });
        return;
      }
      res.status(200).json({ stop: serialized, replayed: result.replayed });
    }),
  );

  return router;
}
