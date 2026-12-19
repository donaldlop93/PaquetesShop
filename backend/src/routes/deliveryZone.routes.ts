import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import {
  createDeliveryZone,
  listDeliveryZones,
  serializeDeliveryZone,
  updateDeliveryZone,
} from '../services/delivery-zone.service.js';

const moneyField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(z.string().regex(new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`)));

const createZoneSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    name: z.string().trim().min(2).max(80),
    feeNio: moneyField(2),
    active: z.boolean().optional(),
  })
  .strict();

const updateZoneSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    feeNio: moneyField(2).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((data) => data.name !== undefined || data.feeNio !== undefined || data.active !== undefined);

const listQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export function createDeliveryZoneRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listQuerySchema, req.query);
      if (query.branchId) assertBranchAccess(req.auth, query.branchId);
      const zones = await listDeliveryZones(deps.prisma, {
        branchId: query.branchId,
        allowedBranchIds: req.auth.role === 'ADMIN' ? undefined : req.auth.branchIds,
        includeInactive: req.auth.role === 'ADMIN' && query.includeInactive === 'true',
      });
      res.status(200).json({ zones: zones.map(serializeDeliveryZone) });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createZoneSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const zone = await createDeliveryZone(deps.prisma, input, { userId: req.auth.userId, ipAddress: req.ip });
      res.status(201).json({ zone: serializeDeliveryZone(zone) });
    }),
  );

  router.patch(
    '/:id',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(updateZoneSchema, req.body);
      const existing = await deps.prisma.deliveryZone.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new HttpError(404, 'DELIVERY_ZONE_NOT_FOUND');
      assertBranchAccess(req.auth, existing.branchId);
      const zone = await updateDeliveryZone(deps.prisma, existing.id, input, { userId: req.auth.userId, ipAddress: req.ip });
      res.status(200).json({ zone: serializeDeliveryZone(zone) });
    }),
  );

  return router;
}
