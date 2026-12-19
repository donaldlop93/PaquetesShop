import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createPayment,
  getPayment,
  listPayments,
  serializePayment,
  serializePaymentListItem,
} from '../services/payment.service.js';

const amountField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/))
  .refine((value) => !/^0(?:\.0{1,2})?$/.test(value), { message: 'Amount must be positive' });

const createPaymentSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    branchId: z.string().trim().min(1).max(64).nullable().optional(),
    cashSessionId: z.string().trim().min(1).max(64).nullable().optional(),
    customerId: z.string().trim().min(1).max(64),
    allocations: z
      .array(
        z
          .object({
            shipmentId: z.string().trim().min(1).max(64),
            amountBaseNio: amountField,
          })
          .strict(),
      )
      .min(1)
      .max(100),
    tenders: z
      .array(
        z
          .object({
            method: z.enum(['CASH_NIO', 'CASH_USD', 'TRANSFER_NIO', 'TRANSFER_USD', 'CARD_POS', 'CHANGE_RETURN']),
            currency: z.enum(['NIO', 'USD']),
            amountOrig: amountField,
            referenceCode: z.string().trim().max(80).nullable().optional(),
          })
          .strict(),
      )
      .min(0)
      .max(20),
    useCredit: z.boolean().optional(),
    creditExceptionReason: z.string().trim().max(300).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const tender of value.tenders) {
      if (
        (tender.method === 'TRANSFER_NIO' || tender.method === 'TRANSFER_USD' || tender.method === 'CARD_POS') &&
        (!tender.referenceCode || tender.referenceCode.trim().length < 3)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tenders'],
          message: 'referenceCode is required for transfers and card payments',
        });
      }
    }
  });

const listPaymentsSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    customerId: z.string().trim().min(1).max(64).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export function createPaymentRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listPaymentsSchema, req.query);
      const result = await listPayments(deps.prisma, req.auth, query);
      res.status(200).json({
        payments: result.payments.map(serializePaymentListItem),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          pages: Math.ceil(result.total / query.limit),
        },
      });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createPaymentSchema, req.body);
      const result = await createPayment(deps.prisma, input, req.auth, req.ip);
      res.status(result.replayed ? 200 : 201).json({
        payment: serializePayment(result.payment),
        replayed: result.replayed,
      });
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const payment = await getPayment(deps.prisma, req.auth, req.params.id);
      res.status(200).json({ payment: serializePayment(payment) });
    }),
  );

  return router;
}
