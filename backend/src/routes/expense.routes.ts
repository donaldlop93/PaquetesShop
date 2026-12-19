import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { createExpense, listExpenses, serializeExpense } from '../services/expense.service.js';
import { isDateOnlyString } from '../utils/accounting-date.js';
import { toDecimal } from '../utils/decimal.js';

const moneyField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/))
  .refine((value) => toDecimal(value).gt(0), 'amount must be positive');

const createSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    cashSessionId: z.string().trim().min(1).max(64).nullish(),
    expenseDate: z.string().trim().refine(isDateOnlyString, 'invalid date'),
    category: z.string().trim().min(2).max(80),
    expenseAcctCode: z.string().trim().min(4).max(20),
    paymentAcctCode: z.string().trim().min(4).max(20),
    description: z.string().trim().min(3).max(300),
    currency: z.enum(['NIO', 'USD']),
    amountOriginal: moneyField,
    receiptImageUrl: z.string().trim().max(300).nullish(),
    payable: z
      .object({
        supplierId: z.string().trim().min(1).max(64),
        invoiceNumber: z.string().trim().min(1).max(60),
        installments: z
          .array(
            z
              .object({
                dueDate: z.string().trim().refine(isDateOnlyString, 'invalid date'),
                amountOriginal: moneyField,
              })
              .strict(),
          )
          .min(1)
          .max(24),
      })
      .strict()
      .optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
    from: z.string().trim().length(10).optional(),
    to: z.string().trim().length(10).optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export function createExpenseRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''), requireRole('ADMIN', 'CONTADOR', 'CAJERO'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const result = await listExpenses(deps.prisma, req.auth, parsed.data);
      res.status(200).json(result);
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      const result = await createExpense(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(201).json({
        expense: serializeExpense(result.expense),
        journalEntryId: result.journalEntryId,
      });
    }),
  );

  return router;
}
