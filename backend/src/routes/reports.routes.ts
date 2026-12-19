import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  getApAging,
  getArAging,
  getBalanceSheet,
  getCashierDashboard,
  getExecutiveDashboard,
  getIncomeStatement,
  getTrialBalance,
} from '../services/reports.service.js';

const branchQuery = z.string().trim().min(1).max(64).optional();
const dateQuery = z.string().trim().min(1).max(10).optional();

const reportQuerySchema = z
  .object({ branchId: branchQuery, from: dateQuery, to: dateQuery, asOf: dateQuery })
  .strict();

export function createReportsRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/trial-balance',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getTrialBalance(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/income-statement',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getIncomeStatement(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/balance-sheet',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getBalanceSheet(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/ar-aging',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getArAging(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/ap-aging',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getApAging(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/dashboard/cashier',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getCashierDashboard(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  router.get(
    '/dashboard/executive',
    requireRole('ADMIN', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const parsed = reportQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR');
      const report = await getExecutiveDashboard(deps.prisma, req.auth, parsed.data);
      res.status(200).json({ report });
    }),
  );

  return router;
}
