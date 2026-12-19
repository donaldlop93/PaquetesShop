import { Router } from 'express';
import { DeliveryRunStatus, FieldCollectionMethod } from '@prisma/client';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import {
  createDeliveryRun,
  getDeliveryRun,
  listCouriers,
  listDeliveryRuns,
  serializeDeliveryRun,
  settleDeliveryRun,
} from '../services/delivery-run.service.js';

const moneyField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(z.string().regex(new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`)));

const createRunSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    courierId: z.string().trim().min(1).max(64),
    vehiclePlate: z.string().trim().max(20).nullable().optional(),
    stops: z
      .array(
        z
          .object({
            shipmentId: z.string().trim().min(1).max(64),
            deliveryZoneId: z.string().trim().min(1).max(64).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

const listRunsQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    status: z.nativeEnum(DeliveryRunStatus).optional(),
  })
  .strict();

const settleSchema = z
  .object({
    cashSessionId: z.string().trim().min(1).max(64),
    courierFeeNio: moneyField(2).optional(),
  })
  .strict();

export function createDeliveryRunRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/couriers',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(z.object({ branchId: z.string().trim().min(1).max(64) }).strict(), req.query);
      assertBranchAccess(req.auth, query.branchId);
      const couriers = await listCouriers(deps.prisma, query.branchId);
      res.status(200).json({ couriers });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createRunSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const run = await createDeliveryRun(deps.prisma, input, { userId: req.auth.userId, ipAddress: req.ip });
      res.status(201).json({ run: serializeDeliveryRun(run) });
    }),
  );

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listRunsQuerySchema, req.query);
      if (query.branchId) assertBranchAccess(req.auth, query.branchId);
      const runs = await listDeliveryRuns(deps.prisma, {
        branchId: query.branchId,
        status: query.status,
        allowedBranchIds: req.auth.role === 'ADMIN' ? undefined : req.auth.branchIds,
        courierUserId: req.auth.role === 'REPARTIDOR' ? req.auth.userId : undefined,
      });
      res.status(200).json({ runs: runs.map(serializeDeliveryRun) });
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const run = await getDeliveryRun(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, run.branchId);
      if (req.auth.role === 'REPARTIDOR' && run.courier.userId !== req.auth.userId) throw new HttpError(403, 'DELIVERY_RUN_FORBIDDEN');
      res.status(200).json({ run: serializeDeliveryRun(run) });
    }),
  );

  router.post(
    '/:id/settle',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(settleSchema, req.body);
      const existing = await getDeliveryRun(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, existing.branchId);
      const result = await settleDeliveryRun(deps.prisma, req.params.id, input, {
        userId: req.auth.userId,
        role: req.auth.role,
        ipAddress: req.ip,
      });
      res.status(200).json({ run: serializeDeliveryRun(result.run), journalEntryId: result.run.journalEntryId, replayed: result.replayed });
    }),
  );

  return router;
}

export const deliveryStopCompleteSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    outcome: z.enum(['DELIVERED', 'FAILED_ATTEMPT']),
    collectionMethod: z.nativeEnum(FieldCollectionMethod).nullable().optional(),
    collectedNio: moneyField(2).nullable().optional(),
    collectedUsd: moneyField(2).nullable().optional(),
    collectedTransferNio: moneyField(2).nullable().optional(),
    transferReference: z.string().trim().max(100).nullable().optional(),
    receivedByName: z.string().trim().max(120).nullable().optional(),
    failureReason: z.string().trim().max(300).nullable().optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    proofPhotoUrl: z.string().trim().max(300).nullable().optional(),
    signatureUrl: z.string().trim().max(300).nullable().optional(),
    clientRecordedAt: z.string().datetime().nullable().optional(),
    isOfflineSync: z.boolean().optional(),
  })
  .strict();
