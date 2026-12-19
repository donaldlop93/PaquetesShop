import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import { quoteShipment } from '../services/pricing.service.js';
import { createShipment, serializeShipment } from '../services/shipment.service.js';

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

const moneyField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(
      z.string().regex(
        new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`),
      ),
    );

const warehouseReceiptSchema = z
  .object({
    number: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9-]+$/),
    pieces: z.number().int().min(1).max(99999),
    grossWeightLb: decimalField(4),
    notes: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

const createShipmentSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    branchId: z.string().trim().min(1).max(64),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    tariffId: z.string().trim().min(1).max(64),
    weightLb: decimalField(4),
    lengthIn: decimalField(2).nullable().optional(),
    widthIn: decimalField(2).nullable().optional(),
    heightIn: decimalField(2).nullable().optional(),
    isSpecialArticle: z.boolean().optional(),
    declaredValueUsd: moneyField(2).nullable().optional(),
    codAmountNio: moneyField(2).nullable().optional(),
    paymentMode: z.enum(['PREPAID', 'FREIGHT_COLLECT', 'CREDIT', 'COD']).optional(),
    description: z.string().trim().min(3).max(300),
    warehouseReceipt: warehouseReceiptSchema.nullable().optional(),
    carrierTracking: z.string().trim().min(1).max(80).nullable().optional(),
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

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createShipmentSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const result = await createShipment(deps.prisma, input, req.auth.userId, req.ip);
      res.status(result.replayed ? 200 : 201).json({
        shipment: serializeShipment(result.shipment),
        replayed: result.replayed,
      });
    }),
  );

  return router;
}
