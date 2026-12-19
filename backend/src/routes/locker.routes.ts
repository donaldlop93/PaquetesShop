import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createPublicLockerRequest,
  listLockerRequests,
  serializeLockerRequest,
  updateLockerRequestStatus,
} from '../services/locker.service.js';

const lockerRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(8).max(30),
    email: z.string().trim().email().max(160).nullable().optional(),
    address: z.string().trim().min(3).max(300).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .strict();

const adminListSchema = z
  .object({
    status: z.enum(['PENDING_REVIEW', 'PENDING_PROVIDER', 'ASSIGNED', 'REJECTED']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();

const adminUpdateSchema = z
  .object({
    status: z.enum(['PENDING_REVIEW', 'ASSIGNED', 'REJECTED']),
    boxNumber: z.string().trim().max(80).nullable().optional(),
    customerId: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export function createLockerRouter(deps: AppLocals): Router {
  const router = Router();
  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const input = parseBody(lockerRequestSchema, req.body);
      const result = await createPublicLockerRequest(deps.prisma, input);
      res.status(result.duplicated ? 200 : 201).json({
        request: serializeLockerRequest(result.request),
        duplicated: result.duplicated,
        message: 'Solicitud recibida. Nuestro equipo de Jinotega la revisará y te contactará por WhatsApp.',
      });
    }),
  );
  return router;
}

export function createLockerAdminRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''), requireRole('ADMIN', 'CAJERO'));
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const query = parseBody(adminListSchema, req.query);
      const requests = await listLockerRequests(deps.prisma, query);
      res.status(200).json({ requests: requests.map(serializeLockerRequest) });
    }),
  );
  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(adminUpdateSchema, req.body);
      const updated = await updateLockerRequestStatus(deps.prisma, req.params.id, input, req.auth, req.ip ?? null);
      res.status(200).json({ request: serializeLockerRequest(updated) });
    }),
  );
  return router;
}
