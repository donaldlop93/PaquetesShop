import { Router } from 'express';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { generateShipmentPdf } from '../services/pdf.service.js';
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
      const { receipt } = await publicReceipt(deps.prisma, req.params.token);
      const first = receipt.shipments[0];
      const pdf = await generateShipmentPdf({
        trackingCode: receipt.shipments.map((item) => item.trackingCode).join(', ') || receipt.receiptNumber,
        status: 'ENTREGADO',
        modality: first?.modality ?? 'NATIONAL',
        description: `Comprobante ${receipt.receiptNumber}`,
        declaredWeightLb: first?.weightLb ?? '0.00',
        verifiedWeightLb: first?.weightLb ?? null,
        currency: 'NIO',
        subtotalOriginal: receipt.shipmentTotalBaseNio ?? '0.00',
        discountPercent: '0.00',
        discountAmountNio: '0.00',
        taxOriginal: '0.00',
        totalOriginal: receipt.shipmentTotalBaseNio ?? '0.00',
        totalBaseNio: receipt.shipmentTotalBaseNio ?? '0.00',
        paidBaseNio: receipt.collectedBaseNio ?? '0.00',
        createdAt: receipt.issuedAt,
        receivedByName: receipt.receivedByName,
        deliveredAt: receipt.deliveredAt,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${receipt.receiptNumber}.pdf"`);
      res.status(200).send(pdf);
    }),
  );

  return router;
}
