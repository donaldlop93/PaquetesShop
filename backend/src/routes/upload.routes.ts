import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';

const FILENAME_PATTERN = /^[0-9a-f-]{36}\.(jpg|webp)$/;
const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;

function detectImageMime(buffer: Buffer): 'image/jpeg' | 'image/webp' | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function createUploadRouter(deps: AppLocals): Router {
  const router = Router();
  const uploadDir = deps.uploadDir;
  router.use(
    requireAuth(deps.prisma, deps.jwtSecret ?? ''),
    requireRole('ADMIN', 'CONTADOR', 'CAJERO'),
  );

  router.post(
    '/',
    express.raw({ type: ['image/jpeg', 'image/webp'], limit: '2mb' }),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const branchIdRaw = req.query.branchId;
      const branchId = typeof branchIdRaw === 'string' ? branchIdRaw.trim() : '';
      if (!branchId) throw new HttpError(400, 'BRANCH_REQUIRED');
      assertBranchAccess(req.auth, branchId);
      const branch = await deps.prisma.branch.findUnique({ where: { id: branchId } });
      if (!branch || !branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');

      if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE');
      const mime = detectImageMime(req.body);
      if (!mime) throw new HttpError(422, 'INVALID_IMAGE');
      const extension = mime === 'image/jpeg' ? 'jpg' : 'webp';
      const filename = `${randomUUID()}.${extension}`;
      const target = path.join(uploadDir, filename);
      await fs.mkdir(uploadDir, { recursive: true });
      await fs.writeFile(target, req.body, { flag: 'wx' });
      try {
        await deps.prisma.uploadedFile.create({
          data: {
            filename,
            branchId,
            uploadedById: req.auth.userId,
            mimeType: mime,
            size: req.body.length,
          },
        });
      } catch (error) {
        await fs.unlink(target).catch(() => undefined);
        throw error;
      }
      void cleanupOrphanUploads(deps, uploadDir).catch(() => undefined);

      res.status(201).json({
        upload: {
          filename,
          url: `/api/v1/uploads/${filename}`,
          size: req.body.length,
          mimeType: mime,
        },
      });
    }),
  );

  router.get(
    '/:filename',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const { filename } = req.params;
      if (!FILENAME_PATTERN.test(filename)) throw new HttpError(404, 'UPLOAD_NOT_FOUND');
      const record = await deps.prisma.uploadedFile.findUnique({ where: { filename } });
      if (!record) throw new HttpError(404, 'UPLOAD_NOT_FOUND');
      assertBranchAccess(req.auth, record.branchId);
      try {
        const data = await fs.readFile(path.join(uploadDir, filename));
        res.setHeader('Content-Type', record.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
        res.status(200).send(data);
      } catch {
        throw new HttpError(404, 'UPLOAD_NOT_FOUND');
      }
    }),
  );

  return router;
}

async function cleanupOrphanUploads(deps: AppLocals, uploadDir: string): Promise<void> {
  const cutoff = new Date(Date.now() - ORPHAN_AGE_MS);
  const oldFiles = await deps.prisma.uploadedFile.findMany({
    where: { createdAt: { lt: cutoff } },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  for (const file of oldFiles) {
    const url = `/api/v1/uploads/${file.filename}`;
    const references = await deps.prisma.businessExpense.count({ where: { receiptImageUrl: url } });
    if (references > 0) continue;
    await deps.prisma.uploadedFile.deleteMany({ where: { id: file.id } });
    await fs.unlink(path.join(uploadDir, file.filename)).catch(() => undefined);
  }
}
