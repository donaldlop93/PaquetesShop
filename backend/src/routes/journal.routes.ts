import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole, assertBranchAccess } from '../middleware/auth.js';
import {
  postJournalEntry,
  reverseJournalEntry,
  serializeJournalEntry,
} from '../services/accounting.service.js';
import { writeAuditLog } from '../services/audit.service.js';
import { isDateOnlyString } from '../utils/accounting-date.js';

const amountField = z.union([z.string().trim().min(1), z.number().finite()]);
const dateField = z.string().refine(isDateOnlyString);

const lineSchema = z.object({
  accountCode: z.string().trim().min(1).max(20),
  debitBase: amountField.optional(),
  creditBase: amountField.optional(),
  currency: z.enum(['NIO', 'USD']).optional(),
  amountOriginal: amountField.optional(),
  exchangeRate: amountField.optional(),
  employeeId: z.string().trim().min(1).nullable().optional(),
  memo: z.string().trim().max(200).nullable().optional(),
});

const createSchema = z.object({
  entryDate: dateField,
  branchId: z.string().trim().min(1),
  description: z.string().trim().min(1).max(300),
  lines: z.array(lineSchema).min(2).max(100),
});

const reverseSchema = z.object({
  entryDate: dateField.optional(),
  description: z.string().trim().min(1).max(300).optional(),
});

export function createJournalRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));
  router.use(requireRole('ADMIN', 'CONTADOR'));

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const entry = await postJournalEntry(deps.prisma, {
        entryDate: input.entryDate,
        branchId: input.branchId,
        sourceModule: 'MANUAL',
        sourceId: `manual-${randomUUID()}`,
        description: input.description,
        createdById: req.auth.userId,
        lines: input.lines,
      });
      await writeAuditLog(deps.prisma, {
        userId: req.auth.userId,
        action: 'JOURNAL_ENTRY_CREATED',
        entityType: 'JournalEntry',
        entityId: entry.id,
        metadata: { entryNumber: entry.entryNumber, sourceModule: 'MANUAL' },
        ipAddress: req.ip,
      });
      res.status(201).json({ journalEntry: serializeJournalEntry(entry) });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const entry = await deps.prisma.journalEntry.findUnique({
        where: { id: req.params.id },
        include: { lines: { include: { account: true } } },
      });
      if (!entry) throw new HttpError(404, 'JOURNAL_ENTRY_NOT_FOUND');
      assertBranchAccess(req.auth, entry.branchId);
      res.status(200).json({ journalEntry: serializeJournalEntry(entry) });
    }),
  );

  router.post(
    '/:id/reverse',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(reverseSchema, req.body ?? {});
      const original = await deps.prisma.journalEntry.findUnique({
        where: { id: req.params.id },
        select: { branchId: true },
      });
      if (!original) throw new HttpError(404, 'JOURNAL_ENTRY_NOT_FOUND');
      assertBranchAccess(req.auth, original.branchId);
      const result = await reverseJournalEntry(deps.prisma, req.params.id, {
        createdById: req.auth.userId,
        entryDate: input.entryDate,
        description: input.description,
      });
      res.status(200).json({
        original: serializeJournalEntry(result.original),
        reversal: serializeJournalEntry(result.reversal),
      });
    }),
  );

  return router;
}
