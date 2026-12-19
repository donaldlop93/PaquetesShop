import { Router } from 'express';
import { ErrandStatus, ErrandType } from '@prisma/client';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import {
  completeErrand,
  createErrand,
  getErrand,
  listErrands,
} from '../services/errand.service.js';

const moneyField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/));

const createErrandSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    courierId: z.string().trim().min(1).max(64),
    type: z.nativeEnum(ErrandType),
    requesterName: z.string().trim().min(2).max(120),
    requesterPhone: z.string().trim().max(20).nullable().optional(),
    pickupAddress: z.string().trim().min(3).max(200),
    dropoffAddress: z.string().trim().min(3).max(200),
    description: z.string().trim().min(3).max(300),
    purchaseAdvanceNio: moneyField.optional(),
    serviceFeeNio: moneyField.optional(),
    isInternalCompany: z.boolean().optional(),
  })
  .strict();

const completeErrandSchema = z
  .object({
    completionLat: z.number().finite().min(-90).max(90),
    completionLng: z.number().finite().min(-180).max(180),
    proofPhotoUrl: z.string().trim().max(300).nullable().optional(),
    completionNotes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const listErrandsQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    status: z.nativeEnum(ErrandStatus).optional(),
    courierId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export function createErrandRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listErrandsQuerySchema, req.query);
      if (query.branchId) assertBranchAccess(req.auth, query.branchId);
      const errands = await listErrands(deps.prisma, {
        branchId: query.branchId,
        status: query.status,
        courierId: query.courierId,
        allowedBranchIds: req.auth.role === 'ADMIN' ? undefined : req.auth.branchIds,
        courierUserId: req.auth.role === 'REPARTIDOR' ? req.auth.userId : undefined,
      });
      res.status(200).json({ errands });
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const errand = await getErrand(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, errand.branchId);
      if (req.auth.role === 'REPARTIDOR' && errand.courier.userId !== req.auth.userId) {
        throw new HttpError(403, 'ERRAND_FORBIDDEN');
      }
      res.status(200).json({ errand });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createErrandSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const errand = await createErrand(deps.prisma, input, { userId: req.auth.userId, ipAddress: req.ip });
      res.status(201).json({ errand });
    }),
  );

  router.patch(
    '/:id/complete',
    requireRole('ADMIN', 'CAJERO', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(completeErrandSchema, req.body);
      const existing = await getErrand(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, existing.branchId);
      const result = await completeErrand(deps.prisma, req.params.id, input, {
        userId: req.auth.userId,
        role: req.auth.role,
        ipAddress: req.ip,
      });
      res.status(200).json({ errand: result.errand, replayed: result.replayed });
    }),
  );

  return router;
}
