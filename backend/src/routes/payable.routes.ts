import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createPayablePayment,
  getPayable,
  listPayables,
  serializePayablePayment,
} from '../services/payable.service.js';
import {
  createSupplier,
  listSuppliers,
  serializeSupplier,
  updateSupplier,
} from '../services/supplier.service.js';
import { isDateOnlyString } from '../utils/accounting-date.js';
import { toDecimal } from '../utils/decimal.js';

const codeField = z
  .string()
  .trim()
  .min(2)
  .max(20)
  .transform((value) => value.toUpperCase());

const createSupplierSchema = z
  .object({
    code: codeField,
    name: z.string().trim().min(1).max(120),
    rucOrEin: z.string().trim().max(30).nullish(),
    currency: z.enum(['NIO', 'USD']).default('USD'),
    phone: z.string().trim().max(30).nullish(),
  })
  .strict();

const updateSupplierSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    rucOrEin: z.string().trim().max(30).nullish(),
    currency: z.enum(['NIO', 'USD']).optional(),
    phone: z.string().trim().max(30).nullish(),
  })
  .strict();

const listSuppliersQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
  })
  .strict();

const listPayablesQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    supplierId: z.string().trim().min(1).max(64).optional(),
    status: z.enum(['OPEN', 'PAID', 'ALL']).default('OPEN'),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

const moneyField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/))
  .refine((value) => toDecimal(value).gt(0), 'amount must be positive');

const createPaymentSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    paymentDate: z.string().trim().refine(isDateOnlyString, 'invalid date'),
    paymentAcctCode: z.enum(['1101.01', '1101.02', '1102.01', '1102.02']),
    cashSessionId: z.string().trim().min(1).max(64).nullish(),
    amountOriginal: moneyField,
    reference: z.string().trim().max(80).nullish(),
  })
  .strict();

export function createSupplierRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      const query = parseBody(listSuppliersQuerySchema, req.query);
      const result = await listSuppliers(deps.prisma, query);
      res.status(200).json(result);
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSupplierSchema, req.body);
      const supplier = await createSupplier(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(201).json({ supplier: serializeSupplier(supplier) });
    }),
  );

  router.patch(
    '/:id',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(updateSupplierSchema, req.body);
      const supplier = await updateSupplier(deps.prisma, req.params.id, input, req.auth, req.ip ?? null);
      res.status(200).json({ supplier: serializeSupplier(supplier) });
    }),
  );

  return router;
}

export function createPayableRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listPayablesQuerySchema, req.query);
      const result = await listPayables(deps.prisma, req.auth, query);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const result = await getPayable(deps.prisma, req.auth, req.params.id);
      res.status(200).json(result);
    }),
  );

  router.post(
    '/:id/payments',
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createPaymentSchema, req.body);
      const result = await createPayablePayment(
        deps.prisma,
        req.params.id,
        input,
        req.auth,
        req.ip ?? null,
      );
      res.status(result.replayed ? 200 : 201).json({
        payment: serializePayablePayment(result.payment),
        replayed: result.replayed,
      });
    }),
  );

  return router;
}
