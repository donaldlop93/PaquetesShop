import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { ensureReceiptPdfByToken } from '../services/receipt-pdf.service.js';
import { publicReceipt, publicTracking } from '../services/public.service.js';

export function createPublicRouter(deps: AppLocals): Router {
  const router = Router();

  router.get(
    '/tracking/:code',
    asyncHandler(async (req, res) => {
      const report = await publicTracking(deps.prisma, req.params.code);
      res.status(200).json(report);
    }),
  );

  router.get(
    '/receipts/:token',
    asyncHandler(async (req, res) => {
      const result = await publicReceipt(deps.prisma, req.params.token);
      res.status(200).json(result);
    }),
  );

  router.get(
    '/receipts/:token/pdf',
    asyncHandler(async (req, res) => {
      const { buffer, receiptNumber } = await ensureReceiptPdfByToken(deps.prisma, deps.uploadDir, req.params.token);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${receiptNumber}.pdf"`);
      res.status(200).send(buffer);
    }),
  );

  return router;
}
