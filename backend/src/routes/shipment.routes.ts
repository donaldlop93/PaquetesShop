import { Router } from 'express';
import { DeliveryChannel, ReconciliationStatus, ShipmentStatus } from '@prisma/client';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { assertBranchAccess, requireAuth, requireRole } from '../middleware/auth.js';
import { quoteShipment } from '../services/pricing.service.js';
import {
  cancelShipment,
  createShipment,
  getShipment,
  listPendingShipments,
  listShipments,
  serializeShipment,
} from '../services/shipment.service.js';
import { transitionShipmentStatus } from '../services/shipment-status.service.js';
import { generateShipmentPdf } from '../services/pdf.service.js';
import { ensureReceiptPdfByToken } from '../services/receipt-pdf.service.js';
import { batchDeliverShipments } from '../services/batch-deliver.service.js';

const nonNegativeDecimalField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(z.string().regex(new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`)));

const decimalField = (maxDecimals: number) =>
  nonNegativeDecimalField(maxDecimals).refine((value) => Number(value) > 0, {
    message: 'Must be greater than zero',
  });

const quoteSchema = z
  .object({
    tariffId: z.string().trim().min(1).max(64),
    weightLb: decimalField(4),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    isSpecialArticle: z.boolean().optional(),
  })
  .strict();

const moneyField = (maxDecimals: number) =>
  z
    .union([z.string(), z.number().finite()])
    .transform((value) => String(value).trim())
    .pipe(
      z.string().regex(
        new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${maxDecimals}})?$`),
      ),
    );

const warehouseReceiptSchema = z
  .object({
    number: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9-]+$/),
    pieces: z.number().int().min(1).max(99999),
    grossWeightLb: nonNegativeDecimalField(4),
    notes: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

const createShipmentSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    branchId: z.string().trim().min(1).max(64),
    customerId: z.string().trim().min(1).max(64).nullable().optional(),
    tariffId: z.string().trim().min(1).max(64),
    weightLb: decimalField(4),
    lengthIn: decimalField(2).nullable().optional(),
    widthIn: decimalField(2).nullable().optional(),
    heightIn: decimalField(2).nullable().optional(),
    isSpecialArticle: z.boolean().optional(),
    declaredValueUsd: moneyField(2).nullable().optional(),
    codAmountNio: moneyField(2).nullable().optional(),
    paymentMode: z.enum(['PREPAID', 'FREIGHT_COLLECT', 'CREDIT', 'COD']).optional(),
    description: z.string().trim().min(3).max(300),
    warehouseReceipt: warehouseReceiptSchema.nullable().optional(),
    carrierTracking: z.string().trim().min(1).max(80).nullable().optional(),
  })
  .strict();

const optionalQueryString = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(1).max(max).optional(),
  );

const listShipmentsQuerySchema = z.object({
  branchId: optionalQueryString(64),
  status: z.nativeEnum(ShipmentStatus).optional(),
  reconciliationStatus: z.nativeEnum(ReconciliationStatus).optional(),
  customerId: optionalQueryString(64),
  search: optionalQueryString(100),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const pendingShipmentsQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(64),
    customerId: z.string().trim().min(1).max(64),
  })
  .strict();

const cancelShipmentSchema = z
  .object({
    reason: z.string().trim().min(5).max(300),
  })
  .strict();

const batchDeliverSchema = z
  .object({
    idempotencyKey: z.string().uuid(),
    customerId: z.string().trim().min(1).max(64),
    branchId: z.string().trim().min(1).max(64).optional(),
    shipmentIds: z.array(z.string().trim().min(1).max(64)).min(1).max(50),
    receivedByName: z.string().trim().min(2).max(120),
    receivedByDocument: z.string().trim().max(30).nullable().optional(),
    deliveryNotes: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

const deliveryRecordSchema = z
  .object({
    channel: z.nativeEnum(DeliveryChannel),
    receivedByName: z.string().trim().min(2).max(120),
    receivedByDocument: z.string().trim().max(30).nullable().optional(),
    deliveryNotes: z.string().trim().max(300).nullable().optional(),
    gpsLat: z.number().min(-90).max(90).nullable().optional(),
    gpsLng: z.number().min(-180).max(180).nullable().optional(),
    proofPhotoUrl: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

const transitionStatusSchema = z
  .object({
    toStatus: z.nativeEnum(ShipmentStatus),
    location: z.string().trim().min(2).max(100),
    notes: z.string().trim().max(300).nullable().optional(),
    warehouseReceipt: z.string().trim().max(40).nullable().optional(),
    awbNumber: z.string().trim().max(40).nullable().optional(),
    deliveryRecord: deliveryRecordSchema.nullable().optional(),
  })
  .strict();

export function createShipmentRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.post(
    '/quote',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(quoteSchema, req.body);
      const quote = await quoteShipment(deps.prisma, {
        tariffId: input.tariffId,
        weightLb: input.weightLb,
        customerId: input.customerId ?? null,
        isSpecialArticle: input.isSpecialArticle ?? false,
      });
      res.status(200).json({ quote });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createShipmentSchema, req.body);
      assertBranchAccess(req.auth, input.branchId);
      const result = await createShipment(deps.prisma, input, req.auth.userId, req.ip);
      res.status(result.replayed ? 200 : 201).json({
        shipment: serializeShipment(result.shipment),
        replayed: result.replayed,
      });
    }),
  );

  router.get(
    '/',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(listShipmentsQuerySchema, req.query);
      if (query.branchId) assertBranchAccess(req.auth, query.branchId);
      const result = await listShipments(deps.prisma, {
        branchId: query.branchId,
        allowedBranchIds: req.auth.role === 'ADMIN' ? undefined : req.auth.branchIds,
        status: query.status,
        reconciliationStatus: query.reconciliationStatus,
        customerId: query.customerId,
        search: query.search,
        page: query.page,
        limit: query.limit,
      });
      res.status(200).json({
        shipments: result.shipments.map(serializeShipment),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          pages: Math.ceil(result.total / query.limit),
        },
      });
    }),
  );

  router.get(
    '/pending',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const query = parseBody(pendingShipmentsQuerySchema, req.query);
      assertBranchAccess(req.auth, query.branchId);
      const shipments = await listPendingShipments(deps.prisma, {
        branchId: query.branchId,
        customerId: query.customerId,
      });
      res.status(200).json({ shipments: shipments.map(serializeShipment) });
    }),
  );

  router.post(
    '/batch-deliver',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(batchDeliverSchema, req.body);
      const result = await batchDeliverShipments(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(result.replayed ? 200 : 201).json(result);
    }),
  );

  router.get(
    '/:id/pdf',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const shipment = await getShipment(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, shipment.branchId);
      const serialized = serializeShipment(shipment);
      if (shipment.status === 'ENTREGADO') {
        const receipt = await deps.prisma.deliveryReceipt.findFirst({
          where: { provisional: false, shipments: { some: { shipmentId: shipment.id } } },
          orderBy: { issuedAt: 'desc' },
          select: { publicToken: true },
        });
        if (receipt) {
          const { buffer, receiptNumber } = await ensureReceiptPdfByToken(deps.prisma, deps.uploadDir, receipt.publicToken);
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `inline; filename="${receiptNumber}.pdf"`);
          res.status(200).send(buffer);
          return;
        }
      }
      const customer = shipment.customerId
        ? await deps.prisma.customer.findUnique({ where: { id: shipment.customerId }, select: { fullName: true } })
        : null;
      const pdf = await generateShipmentPdf({
        trackingCode: serialized.trackingCode,
        status: shipment.status,
        modality: shipment.modality,
        description: shipment.description,
        declaredWeightLb: shipment.declaredWeightLb.toFixed(2),
        verifiedWeightLb: shipment.verifiedWeightLb ? shipment.verifiedWeightLb.toFixed(2) : null,
        currency: shipment.currency,
        subtotalOriginal: shipment.subtotalOriginal.toFixed(2),
        discountPercent: shipment.discountPercent.toFixed(2),
        discountAmountNio: shipment.discountAmountNio.toFixed(2),
        taxOriginal: shipment.taxOriginal.toFixed(2),
        totalOriginal: shipment.totalOriginal.toFixed(2),
        totalBaseNio: shipment.totalBaseNio.toFixed(2),
        paidBaseNio: shipment.paidBaseNio.toFixed(2),
        createdAt: shipment.createdAt.toISOString(),
        warehouseReceiptNumber: serialized.warehouseReceipt?.number ?? null,
        customerName: customer?.fullName ?? null,
        deliveredAt: shipment.deliveredAt ? shipment.deliveredAt.toISOString() : null,
        receivedByName: shipment.receivedByName,
      });
      const safeCode = shipment.trackingCode.replace(/[^A-Za-z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${safeCode}.pdf"`);
      res.status(200).send(pdf);
    }),
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'CONTADOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const shipment = await getShipment(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, shipment.branchId);
      res.status(200).json({ shipment: serializeShipment(shipment) });
    }),
  );

  router.patch(
    '/:id/status',
    requireRole('ADMIN', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(transitionStatusSchema, req.body);
      const existing = await getShipment(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, existing.branchId);
      const shipment = await transitionShipmentStatus(
        deps.prisma,
        req.params.id,
        {
          ...input,
          warehouseReceipt: input.warehouseReceipt ?? null,
          awbNumber: input.awbNumber ?? null,
          deliveryRecord: input.deliveryRecord ?? null,
        },
        { userId: req.auth.userId, role: req.auth.role, ipAddress: req.ip },
      );
      res.status(200).json({ shipment: serializeShipment(shipment) });
    }),
  );

  router.post(
    '/:id/cancel',
    requireRole('ADMIN', 'CAJERO'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(cancelShipmentSchema, req.body);
      const existing = await getShipment(deps.prisma, req.params.id);
      assertBranchAccess(req.auth, existing.branchId);
      const shipment = await cancelShipment(deps.prisma, req.params.id, {
        reason: input.reason,
        userId: req.auth.userId,
        ipAddress: req.ip,
      });
      res.status(200).json({ shipment: serializeShipment(shipment) });
    }),
  );

  return router;
}
