import type { Prisma, PrismaClient, ShipmentStatus } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import {
  fetchCargoTrackTracking,
  mapCargoTrackStatus,
  type CargoTrackConfig,
} from '../integrations/cargotrack-client.js';
import { writeAuditLog } from './audit.service.js';
import { enqueueMilestoneNotification } from './whatsapp.service.js';
import { shipmentInclude, type ShipmentDetail } from './shipment.service.js';

export interface CargoTrackSyncActor {
  userId: string;
  ipAddress?: string | null;
}

export interface CargoTrackSyncOptions {
  config: CargoTrackConfig;
  fetchImpl?: typeof fetch;
  reference?: string | null;
  className?: 'tracking' | 'order' | 'warehouse';
  actor: CargoTrackSyncActor;
}

export interface CargoTrackSyncResult {
  synced: boolean;
  pendingValidation: boolean;
  error?: string;
  shipment: ShipmentDetail;
}

const CHAIN: ShipmentStatus[] = [
  'REGISTRADO',
  'EN_BODEGA_MIAMI',
  'EN_TRANSITO',
  'EN_PAIS_DESTINO',
  'EN_BODEGA_JINOTEGA',
  'EN_RUTA_ENTREGA',
  'ENTREGADO',
];

const TERMINAL: ShipmentStatus[] = ['ENTREGADO', 'DEVUELTO', 'ANULADO', 'ABANDONADO'];

function rank(status: ShipmentStatus): number {
  return CHAIN.indexOf(status);
}

async function ensureOpenIncident(
  tx: Prisma.TransactionClient,
  shipmentId: string,
  branchId: string,
  description: string,
  reportedById: string,
): Promise<void> {
  const existing = await tx.shipmentIncident.findFirst({
    where: { shipmentId, type: 'OTHER', status: { in: ['OPEN', 'IN_REVIEW'] }, description },
  });
  if (existing) return;
  await tx.shipmentIncident.create({
    data: { shipmentId, branchId, type: 'OTHER', status: 'OPEN', description, reportedById },
  });
}

export async function syncShipmentWithCargoTrack(
  prisma: PrismaClient,
  shipmentId: string,
  options: CargoTrackSyncOptions,
): Promise<CargoTrackSyncResult> {
  const initial = await prisma.shipment.findUnique({
    where: { id: shipmentId },
    include: { warehouseReceipt: true },
  });
  if (!initial) throw new HttpError(404, 'SHIPMENT_NOT_FOUND');

  const reference = (options.reference?.trim() || initial.carrierTracking || initial.warehouseReceipt?.number || initial.trackingCode).trim();
  const className = options.className ?? (/^WR-/i.test(reference) ? 'warehouse' : 'tracking');
  const fetched = await fetchCargoTrackTracking(options.config, { className, reference }, options.fetchImpl);

  if (!fetched.ok) {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Shipment" WHERE "id" = ${shipmentId} FOR UPDATE`;
      const shipment = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId } });
      await tx.shipment.update({
        where: { id: shipmentId },
        data: { reconciliationStatus: 'PENDING_VALIDATION', version: { increment: 1 } },
      });
      const description = `CARGOTRACK_SYNC_FAILED: ${fetched.error} (${reference})`;
      await ensureOpenIncident(tx, shipmentId, shipment.branchId, description, options.actor.userId);
      await writeAuditLog(tx, {
        userId: options.actor.userId,
        action: 'CARGO_TRACK_SYNC_FAILED',
        entityType: 'Shipment',
        entityId: shipmentId,
        metadata: { trackingCode: shipment.trackingCode, reference, error: fetched.error },
        ipAddress: options.actor.ipAddress,
      });
      const updated = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: shipmentInclude });
      return { synced: false, pendingValidation: true, error: fetched.error, shipment: updated };
    });
  }

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Shipment" WHERE "id" = ${shipmentId} FOR UPDATE`;
    const shipment = await tx.shipment.findUniqueOrThrow({
      where: { id: shipmentId },
      include: { events: { select: { notes: true } } },
    });

    if (TERMINAL.includes(shipment.status)) {
      return { synced: true, pendingValidation: shipment.reconciliationStatus === 'PENDING_VALIDATION', shipment: await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: shipmentInclude }) };
    }

    const events = [...fetched.events].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
    const mapped = events
      .map((event) => ({ event, target: mapCargoTrackStatus(event.code) }))
      .filter((entry): entry is { event: (typeof events)[number]; target: ShipmentStatus } => entry.target !== null);

    let currentStatus = shipment.status;
    const currentRank = rank(currentStatus);
    const advanceTargets = mapped
      .map((entry) => entry.target)
      .filter((target) => target !== 'ENTREGADO' && rank(target) > currentRank)
      .sort((a, b) => rank(a) - rank(b));
    const target = advanceTargets.length ? advanceTargets[advanceTargets.length - 1] : null;
    const now = new Date();
    const updateData: Prisma.ShipmentUpdateInput = {};
    let changed = false;

    if (target) {
      updateData.status = target;
      updateData.version = { increment: 1 };
      if (rank(target) >= rank('EN_BODEGA_MIAMI') && !shipment.arrivedWarehouseAt) updateData.arrivedWarehouseAt = now;
      if (rank(target) >= rank('EN_BODEGA_JINOTEGA') && !shipment.enteredJinotegaAt) updateData.enteredJinotegaAt = now;
      await tx.shipment.update({ where: { id: shipmentId }, data: updateData });
      const targetEvent = [...mapped].reverse().find((entry) => entry.target === target)?.event;
      await tx.shipmentEvent.create({
        data: {
          shipmentId,
          fromStatus: currentStatus,
          toStatus: target,
          location: 'CARGO_TRACK',
          notes: targetEvent ? `CargoTrack ${targetEvent.code}: ${targetEvent.description ?? ''}`.trim() : null,
          createdById: options.actor.userId,
        },
      });
      await enqueueMilestoneNotification(tx, shipmentId, target, now);
      currentStatus = target;
      changed = true;
    }

    const deliveredReported = mapped.some((entry) => entry.target === 'ENTREGADO');
    let deliveryPending = false;
    if (deliveredReported) {
      deliveryPending = true;
      await ensureOpenIncident(
        tx,
        shipmentId,
        shipment.branchId,
        'CargoTrack informa ENTREGADO (código 18); requiere registro de entrega (deliveryRecord).',
        options.actor.userId,
      );
    }

    const knownNotes = new Set(shipment.events.map((event) => event.notes).filter((note): note is string => Boolean(note)));
    for (const event of events) {
      const mappedStatus = mapCargoTrackStatus(event.code);
      const note = `CargoTrack ${event.code} (${event.date ?? 'sin fecha'}): ${event.description ?? ''}`.trim();
      if (mappedStatus || knownNotes.has(note)) continue;
      await tx.shipmentEvent.create({
        data: {
          shipmentId,
          fromStatus: currentStatus,
          toStatus: currentStatus,
          location: 'CARGO_TRACK',
          notes: note,
          createdById: options.actor.userId,
        },
      });
      knownNotes.add(note);
    }

    const finalReconciliation = deliveryPending
      ? 'PENDING_VALIDATION'
      : shipment.warehouseReceiptId && shipment.manifestId
        ? 'MATCHED'
        : 'PENDING_VALIDATION';
    if (finalReconciliation !== shipment.reconciliationStatus || changed || deliveryPending) {
      await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          reconciliationStatus: finalReconciliation,
          ...(changed ? {} : { version: { increment: 1 } }),
        },
      });
    }

    await writeAuditLog(tx, {
      userId: options.actor.userId,
      action: 'CARGO_TRACK_SYNCED',
      entityType: 'Shipment',
      entityId: shipmentId,
      metadata: {
        trackingCode: shipment.trackingCode,
        reference,
        eventCount: events.length,
        fromStatus: shipment.status,
        toStatus: currentStatus,
        deliveryPending,
      },
      ipAddress: options.actor.ipAddress,
    });

    const updated = await tx.shipment.findUniqueOrThrow({ where: { id: shipmentId }, include: shipmentInclude });
    return { synced: true, pendingValidation: finalReconciliation === 'PENDING_VALIDATION', shipment: updated };
  });
}
