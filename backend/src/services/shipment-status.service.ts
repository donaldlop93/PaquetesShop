import type {
  DeliveryChannel,
  PrismaClient,
  ShipmentStatus,
  UserRole,
} from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { writeAuditLog } from './audit.service.js';
import { enqueueMilestoneNotification } from './whatsapp.service.js';
import { shipmentInclude } from './shipment.service.js';

export interface DeliveryRecordInput {
  channel: DeliveryChannel;
  receivedByName: string;
  receivedByDocument?: string | null;
  deliveryNotes?: string | null;
  gpsLat?: number | null;
  gpsLng?: number | null;
  proofPhotoUrl?: string | null;
}

export interface TransitionShipmentStatusInput {
  toStatus: ShipmentStatus;
  location: string;
  notes?: string | null;
  warehouseReceipt?: string | null;
  awbNumber?: string | null;
  deliveryRecord?: DeliveryRecordInput | null;
}

export interface TransitionActor {
  userId: string;
  role: UserRole;
  ipAddress?: string | null;
}

const ALLOWED_TRANSITIONS: Partial<Record<ShipmentStatus, ShipmentStatus[]>> = {
  REGISTRADO: ['EN_BODEGA_MIAMI'],
  EN_BODEGA_MIAMI: ['EN_TRANSITO'],
  EN_TRANSITO: ['EN_PAIS_DESTINO'],
  EN_PAIS_DESTINO: ['EN_BODEGA_JINOTEGA'],
  EN_BODEGA_JINOTEGA: ['EN_RUTA_ENTREGA', 'ENTREGADO'],
  EN_RUTA_ENTREGA: ['ENTREGADO', 'EN_BODEGA_JINOTEGA'],
};

const TERMINAL_STATUSES: ShipmentStatus[] = ['ENTREGADO', 'DEVUELTO', 'ANULADO', 'ABANDONADO'];
const OPERATOR_TARGETS: ShipmentStatus[] = ['EN_BODEGA_MIAMI', 'EN_TRANSITO', 'EN_PAIS_DESTINO', 'EN_BODEGA_JINOTEGA'];

function roleCanTransition(role: UserRole, from: ShipmentStatus, to: ShipmentStatus): boolean {
  if (role === 'ADMIN' || role === 'CAJERO') return true;
  if (role === 'OPERADOR_BODEGA') return OPERATOR_TARGETS.includes(to) && !['EN_RUTA_ENTREGA', 'ENTREGADO'].includes(from);
  if (role === 'REPARTIDOR') {
    return from === 'EN_RUTA_ENTREGA' && (to === 'ENTREGADO' || to === 'EN_BODEGA_JINOTEGA');
  }
  return false;
}

function validateDeliveryRecord(record: DeliveryRecordInput): void {
  const hasLat = record.gpsLat !== undefined && record.gpsLat !== null;
  const hasLng = record.gpsLng !== undefined && record.gpsLng !== null;
  if (hasLat !== hasLng) throw new HttpError(400, 'VALIDATION_ERROR');
  if (hasLat && (!Number.isFinite(record.gpsLat) || record.gpsLat! < -90 || record.gpsLat! > 90)) {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
  if (hasLng && (!Number.isFinite(record.gpsLng) || record.gpsLng! < -180 || record.gpsLng! > 180)) {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
  if (record.channel === 'MOTOMANDADO') {
    const proof = record.proofPhotoUrl?.trim() ?? '';
    const validProof = /^\/api\/v1\/uploads\/[A-Za-z0-9._-]+$/.test(proof) || /^https?:\/\/[^\s]+$/.test(proof);
    if (!hasLat || !hasLng || !validProof) throw new HttpError(400, 'VALIDATION_ERROR');
  }
}

export async function transitionShipmentStatus(
  prisma: PrismaClient,
  shipmentId: string,
  input: TransitionShipmentStatusInput,
  actor: TransitionActor,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Shipment" WHERE "id" = ${shipmentId} FOR UPDATE
    `;
    if (!locked.length) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');

    const shipment = await tx.shipment.findUniqueOrThrow({
      where: { id: shipmentId },
      include: { branch: { select: { code: true } } },
    });
    if (TERMINAL_STATUSES.includes(shipment.status)) throw new HttpError(409, 'SHIPMENT_TERMINAL_STATE');
    if (!roleCanTransition(actor.role, shipment.status, input.toStatus)) {
      throw new HttpError(403, 'ROLE_FORBIDDEN');
    }
    if (!(ALLOWED_TRANSITIONS[shipment.status] ?? []).includes(input.toStatus)) {
      throw new HttpError(409, 'INVALID_STATUS_TRANSITION');
    }

    const location = input.location.trim();
    if (location.length < 2 || location.length > 100) throw new HttpError(400, 'VALIDATION_ERROR');
    const notes = input.notes?.trim() || null;

    if (input.toStatus === 'ENTREGADO') {
      if (!input.deliveryRecord) throw new HttpError(400, 'VALIDATION_ERROR');
      validateDeliveryRecord(input.deliveryRecord);
    }

    let warehouseReceiptId = shipment.warehouseReceiptId;
    if (input.warehouseReceipt) {
      const number = input.warehouseReceipt.trim().toUpperCase();
      if (number.length < 3 || number.length > 40) throw new HttpError(400, 'VALIDATION_ERROR');
      const existing = await tx.warehouseReceipt.findUnique({ where: { number } });
      const receipt =
        existing ??
        (await tx.warehouseReceipt.create({
          data: { number, pieces: 1, grossWeight: shipment.declaredWeightLb },
        }));
      warehouseReceiptId = receipt.id;
    }

    let manifestId = shipment.manifestId;
    if (input.awbNumber) {
      const awbNumber = input.awbNumber.trim().toUpperCase();
      if (awbNumber.length < 3 || awbNumber.length > 40) throw new HttpError(400, 'VALIDATION_ERROR');
      let manifest = await tx.manifest.findUnique({ where: { awbNumber } });
      if (!manifest) {
        manifest = await tx.manifest.create({
          data: {
            awbNumber,
            modality: shipment.modality,
            totalPieces: 1,
            totalWeight: shipment.declaredWeightLb,
            shippedAt: input.toStatus === 'EN_TRANSITO' ? new Date() : null,
          },
        });
      } else if (input.toStatus === 'EN_TRANSITO' && !manifest.shippedAt) {
        manifest = await tx.manifest.update({ where: { id: manifest.id }, data: { shippedAt: new Date() } });
      }
      manifestId = manifest.id;
    } else if (input.toStatus === 'EN_TRANSITO' && shipment.manifestId) {
      await tx.manifest.updateMany({ where: { id: shipment.manifestId, shippedAt: null }, data: { shippedAt: new Date() } });
    }

    const now = new Date();
    const data: Record<string, unknown> = {
      status: input.toStatus,
      version: { increment: 1 },
      warehouseReceiptId,
      manifestId,
      reconciliationStatus: warehouseReceiptId && manifestId ? 'MATCHED' : shipment.reconciliationStatus,
    };
    if (input.toStatus === 'EN_BODEGA_MIAMI' && !shipment.arrivedWarehouseAt) data.arrivedWarehouseAt = now;
    if (input.toStatus === 'EN_BODEGA_JINOTEGA' && !shipment.enteredJinotegaAt) data.enteredJinotegaAt = now;
    if (input.toStatus === 'ENTREGADO' && input.deliveryRecord) {
      const record = input.deliveryRecord;
      data.deliveryChannel = record.channel;
      data.receivedByName = record.receivedByName.trim();
      data.receivedByDocument = record.receivedByDocument?.trim() || null;
      data.deliveryNotes = record.deliveryNotes?.trim() || null;
      data.deliveryLat = record.gpsLat !== undefined && record.gpsLat !== null ? String(record.gpsLat) : null;
      data.deliveryLng = record.gpsLng !== undefined && record.gpsLng !== null ? String(record.gpsLng) : null;
      data.proofPhotoUrl = record.proofPhotoUrl?.trim() || null;
      data.deliveredAt = now;
      data.deliveredByUserId = actor.userId;
    }

    await tx.shipment.update({ where: { id: shipmentId }, data });
    await tx.shipmentEvent.create({
      data: {
        shipmentId,
        fromStatus: shipment.status,
        toStatus: input.toStatus,
        location,
        notes,
        createdById: actor.userId,
      },
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'SHIPMENT_STATUS_CHANGED',
      entityType: 'Shipment',
      entityId: shipmentId,
      metadata: {
        trackingCode: shipment.trackingCode,
        fromStatus: shipment.status,
        toStatus: input.toStatus,
        location,
        warehouseReceipt: input.warehouseReceipt ?? null,
        awbNumber: input.awbNumber ?? null,
      },
      ipAddress: actor.ipAddress,
    });
    await enqueueMilestoneNotification(tx, shipmentId, input.toStatus, now);
    return tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: shipmentInclude });
  });
}
