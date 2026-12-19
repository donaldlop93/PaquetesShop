import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getSettings, serializeSettings, updateSettings } from '../services/settings.service.js';

const updateSchema = z
  .object({
    autoLockerEnabled: z.boolean().optional(),
    cargotrackSyncEnabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

export function createSettingsRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''), requireRole('ADMIN'));

  router.get(
    '/settings',
    asyncHandler(async (_req, res) => {
      const settings = await getSettings(deps.prisma);
      res.status(200).json({ settings: serializeSettings(settings) });
    }),
  );

  router.patch(
    '/settings',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(updateSchema, req.body);
      const settings = await updateSettings(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(200).json({ settings: serializeSettings(settings) });
    }),
  );

  return router;
}
