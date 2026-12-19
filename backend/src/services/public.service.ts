import type { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';

const publicEventSelect = { toStatus: true, createdAt: true } as const;

type PublicShipment = Prisma.ShipmentGetPayload<{
  include: {
    events: { select: typeof publicEventSelect };
  };
}>;

function serializePublicShipment(shipment: PublicShipment) {
  return {
    trackingCode: shipment.trackingCode,
    modality: shipment.modality,
    status: shipment.status,
    weightLb: (shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(2),
    deliveredAt: shipment.deliveredAt ? shipment.deliveredAt.toISOString() : null,
    events: shipment.events
      .slice()
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((event) => ({ status: event.toStatus, date: event.createdAt.toISOString() })),
  };
}

function trackingInclude() {
  return {
    events: { select: publicEventSelect, orderBy: { createdAt: 'asc' as const } },
  } satisfies Prisma.ShipmentInclude;
}

export async function publicTracking(prisma: PrismaClient, rawCode: string) {
  const code = rawCode.trim();
  if (!code || code.length > 80) throw new HttpError(422, 'INVALID_TRACKING_CODE');
  const include = trackingInclude();
  const shipment = await prisma.shipment.findFirst({
    where: {
      OR: [
        { trackingCode: { equals: code, mode: 'insensitive' } },
        { carrierTracking: { equals: code, mode: 'insensitive' } },
      ],
    },
    include,
  });
  if (shipment) {
    return { query: code, type: 'SHIPMENT' as const, shipments: [serializePublicShipment(shipment)] };
  }
  const warehouseReceipt = await prisma.warehouseReceipt.findFirst({
    where: { number: { equals: code, mode: 'insensitive' } },
    include: { shipments: { include, orderBy: { trackingCode: 'asc' } } },
  });
  if (!warehouseReceipt || warehouseReceipt.shipments.length === 0) {
    throw new HttpError(404, 'TRACKING_NOT_FOUND');
  }
  return {
    query: code,
    type: 'WAREHOUSE_RECEIPT' as const,
    warehouseReceipt: {
      number: warehouseReceipt.number,
      pieces: warehouseReceipt.pieces,
      grossWeightLb: warehouseReceipt.grossWeight.toFixed(2),
    },
    shipments: warehouseReceipt.shipments.map(serializePublicShipment),
  };
}

function asSnapshotRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numberOrNull(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export async function publicReceipt(prisma: PrismaClient, token: string) {
  const normalized = token.trim();
  if (!/^[a-f0-9]{32,128}$/i.test(normalized)) throw new HttpError(404, 'RECEIPT_NOT_FOUND');
  const receipt = await prisma.deliveryReceipt.findUnique({
    where: { publicToken: normalized },
    include: {
      shipments: {
        include: {
          shipment: {
            select: {
              trackingCode: true,
              modality: true,
              status: true,
              declaredWeightLb: true,
              verifiedWeightLb: true,
              deliveredAt: true,
            },
          },
        },
      },
    },
  });
  if (!receipt || receipt.provisional) throw new HttpError(404, 'RECEIPT_NOT_FOUND');
  const snapshot = asSnapshotRecord(receipt.snapshot);
  return {
    receipt: {
      receiptNumber: receipt.receiptNumber,
      issuedAt: receipt.issuedAt.toISOString(),
      channel: receipt.channel,
      provisional: receipt.provisional,
      deliveredAt: stringOrNull(snapshot.deliveredAt),
      receivedByName: stringOrNull(snapshot.receivedByName),
      collectionMethod: stringOrNull(snapshot.collectionMethod),
      shipmentTotalBaseNio: numberOrNull(snapshot.shipmentTotalBaseNio),
      deliveryFeeNio: numberOrNull(snapshot.deliveryFeeNio),
      collectedNio: numberOrNull(snapshot.collectedNio),
      collectedUsd: numberOrNull(snapshot.collectedUsd),
      collectedTransferNio: numberOrNull(snapshot.collectedTransferNio),
      collectedBaseNio: numberOrNull(snapshot.collectedBaseNio),
      exchangeRate: numberOrNull(snapshot.exchangeRate),
      shipments: receipt.shipments.map(({ shipment }) => ({
        trackingCode: shipment.trackingCode,
        modality: shipment.modality,
        status: shipment.status,
        weightLb: (shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(2),
        deliveredAt: shipment.deliveredAt ? shipment.deliveredAt.toISOString() : null,
      })),
    },
  };
}
