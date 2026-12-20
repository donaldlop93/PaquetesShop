import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createCodSettlement,
  listCodSettlements,
  listPendingCodSettlements,
} from '../services/cod-settlement.service.js';
import { toDecimal } from '../utils/decimal.js';

const moneyField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/))
  .refine((value) => toDecimal(value).gte(0), 'commission must be non-negative');

const createSchema = z
  .object({
    shipmentId: z.string().trim().min(1).max(64),
    commissionNio: moneyField.optional(),
    paymentAcctCode: z.enum(['1101.01', '1102.01']),
    cashSessionId: z.string().trim().min(1).max(64).nullable().optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    customerId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

const pendingQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export function createCodSettlementRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listQuerySchema, req.query);
      const result = await listCodSettlements(deps.prisma, req.auth, query);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/pending',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(pendingQuerySchema, req.query);
      const result = await listPendingCodSettlements(deps.prisma, req.auth, query);
      res.status(200).json(result);
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      const result = await createCodSettlement(deps.prisma, req.auth, input, req.ip ?? null);
      res.status(201).json({ settlement: result.settlement, replayed: result.replayed });
    }),
  );

  return router;
}
