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

const optionalQueryString = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(1).max(max).optional(),
  );

const listSchema = z
  .object({
    branchId: optionalQueryString(64),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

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
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listSchema, req.query);
      if (query.branchId) assertBranchAccess(req.auth, query.branchId);
      const where =
        query.branchId !== undefined
          ? { branchId: query.branchId }
          : req.auth.role === 'ADMIN'
            ? {}
            : { branchId: { in: req.auth.branchIds } };
      const [entries, total] = await Promise.all([
        deps.prisma.journalEntry.findMany({
          where,
          include: { lines: { include: { account: true } } },
          orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        deps.prisma.journalEntry.count({ where }),
      ]);
      res.status(200).json({
        journalEntries: entries.map(serializeJournalEntry),
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          pages: Math.ceil(total / query.limit),
        },
      });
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
