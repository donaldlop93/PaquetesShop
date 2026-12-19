import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import {
  closeCashSession,
  getCurrentCashSession,
  openCashSession,
  serializeClosedCashSession,
  serializeOpenCashSession,
} from '../services/cash-session.service.js';

const moneyField = z
  .union([z.string(), z.number().finite()])
  .transform((value) => String(value).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/));

const openSchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    openingCashNio: moneyField,
    openingCashUsd: moneyField,
  })
  .strict();

const closeSchema = z
  .object({
    countedCashNio: moneyField,
    countedCashUsd: moneyField,
  })
  .strict();

export function createCashSessionRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/open',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(openSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const session = await openCashSession(
        deps.prisma,
        input,
        { userId: req.auth.userId, role: req.auth.role },
        req.ip,
      );
      res.status(201).json({ session: serializeOpenCashSession(session) });
    }),
  );

  router.get(
    '/current',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const branchIdRaw = req.query.branchId;
      const branchId = typeof branchIdRaw === 'string' && branchIdRaw.trim() ? branchIdRaw.trim() : req.auth.branchId;
      assertBranchAccess(req.auth, branchId);
      const session = await getCurrentCashSession(deps.prisma, req.auth.userId, branchId);
      res.status(200).json({ session: session ? serializeOpenCashSession(session) : null });
    }),
  );

  router.post(
    '/:id/close',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(closeSchema, req.body);
      const existing = await deps.prisma.cashRegisterSession.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new HttpError(404, 'CASH_SESSION_NOT_FOUND');
      assertBranchAccess(req.auth, existing.branchId);
      const session = await closeCashSession(
        deps.prisma,
        req.params.id,
        input,
        { userId: req.auth.userId, role: req.auth.role },
        req.ip,
      );
      res.status(200).json({ session: serializeClosedCashSession(session) });
    }),
  );

  return router;
}
