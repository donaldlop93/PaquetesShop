import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { requireAuth } from '../middleware/auth.js';

const FILENAME_PATTERN = /^[0-9a-f-]{36}\.(jpg|webp)$/;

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
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/',
    express.raw({ type: ['image/jpeg', 'image/webp'], limit: '2mb' }),
    asyncHandler(async (req, res) => {
      if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE');
      const mime = detectImageMime(req.body);
      if (!mime) throw new HttpError(422, 'INVALID_IMAGE');
      const extension = mime === 'image/jpeg' ? 'jpg' : 'webp';
      const filename = `${randomUUID()}.${extension}`;
      await fs.mkdir(uploadDir, { recursive: true });
      await fs.writeFile(path.join(uploadDir, filename), req.body, { flag: 'wx' });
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
      const { filename } = req.params;
      if (!FILENAME_PATTERN.test(filename)) throw new HttpError(404, 'UPLOAD_NOT_FOUND');
      const mime = filename.endsWith('.jpg') ? 'image/jpeg' : 'image/webp';
      try {
        const data = await fs.readFile(path.join(uploadDir, filename));
        res.setHeader('Content-Type', mime);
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
