import { Router, type Request } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getCustomerLedger } from '../services/customer-ledger.service.js';
import {
  getCustomer,
  listCustomers,
  serializeCustomer,
  updateCustomer,
  upsertCustomer,
} from '../services/customer.service.js';

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
const emailField = z.union([z.string().trim().email().max(120), z.literal(''), z.null()]).optional();
const creditLimitField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/))
  .optional();

const customerFields = {
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(8).max(25),
  email: emailField,
  address: nullableText(200),
  fiscalName: nullableText(120),
  taxId: nullableText(30),
  nationalIdOrRuc: nullableText(30),
  fiscalAddress: nullableText(200),
  whatsappOptIn: z.boolean().optional(),
  creditEnabled: z.boolean().optional(),
  creditLimitNio: creditLimitField,
};

const createCustomerSchema = z.object(customerFields).strict();
const updateCustomerSchema = z
  .object({
    ...customerFields,
    fullName: customerFields.fullName.optional(),
    phone: customerFields.phone.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

function assertCreditPermission(req: Request) {
  if (req.auth?.role === 'ADMIN') return;
  if (req.body && typeof req.body === 'object') {
    const body = req.body as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(body, 'creditEnabled') || Object.prototype.hasOwnProperty.call(body, 'creditLimitNio')) {
      throw new HttpError(403, 'CREDIT_FIELDS_FORBIDDEN');
    }
  }
}

const ledgerQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export function createCustomerRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const result = await listCustomers(deps.prisma, search);
      res.status(200).json({ customers: result.customers.map(serializeCustomer), total: result.total });
    }),
  );

  router.get(
    '/:id/ledger',
    requireRole('ADMIN', 'CAJERO', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(ledgerQuerySchema, req.query);
      const ledger = await getCustomerLedger(deps.prisma, req.auth, req.params.id, query);
      res.status(200).json(ledger);
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      const customer = await getCustomer(deps.prisma, req.params.id);
      res.status(200).json({ customer: serializeCustomer(customer) });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      assertCreditPermission(req);
      const input = parseBody(createCustomerSchema, req.body);
      const result = await upsertCustomer(deps.prisma, input, req.auth.userId, req.ip);
      res.status(result.created ? 201 : 200).json({
        customer: serializeCustomer(result.customer),
        created: result.created,
      });
    }),
  );

  router.patch(
    '/:id',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      assertCreditPermission(req);
      const input = parseBody(updateCustomerSchema, req.body);
      const customer = await updateCustomer(deps.prisma, req.params.id, input, req.auth.userId, req.ip);
      res.status(200).json({ customer: serializeCustomer(customer) });
    }),
  );

  return router;
}
