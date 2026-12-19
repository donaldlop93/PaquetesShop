import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { processCargotrackAccountCallback, type CargotrackAccountCallback } from '../services/cargotrack-account.service.js';

function parsePayload(raw: unknown): CargotrackAccountCallback {
  if (!raw || typeof raw !== 'object') return {};
  return raw as CargotrackAccountCallback;
}

export function createCargotrackAccountWebhookRouter(deps: AppLocals): Router {
  const router = Router();
  const handler = asyncHandler(async (req, res) => {
    if (!deps.cargotrackWebhookSecret) throw new HttpError(503, 'CARGOTRACK_WEBHOOK_NOT_CONFIGURED');
    const payload = req.method === 'GET' ? (req.query as Record<string, unknown>) : parsePayload(req.body);
    const result = await processCargotrackAccountCallback(deps.prisma, req.params.token, deps.cargotrackWebhookSecret, payload);
    res.status(200).json(result);
  });
  router.get('/cargotrack-account/:token', handler);
  router.post('/cargotrack-account/:token', handler);
  return router;
}
