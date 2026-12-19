import { Prisma, type PaymentMode, type PrismaClient, type ServiceModality, type ShipmentStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import { HttpError } from '../http/errors.js';
import { parseManifestCsv, ManifestCsvError, type ManifestField, type ParsedManifestRow } from '../utils/csv-manifest.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { normalizeNicaraguaPhone } from '../utils/phone.js';
import { writeAuditLog } from './audit.service.js';
import { upsertCustomer } from './customer.service.js';
import { calculatePricing, type PricingCurrency } from './pricing-core.js';
import { createShipment } from './shipment.service.js';

export interface ImportActor {
  userId: string;
  branchId: string;
  role: string;
  branchIds: string[];
}

export interface ImportCargotrackInput {
  csv: string;
  branchId?: string;
  dryRun?: boolean;
}

export type ImportRowStatus = 'NUEVA_GUIA' | 'CONCILIAR_INGRESO' | 'DISCREPANCIA_PESO' | 'ERROR';

export interface ImportRowResult {
  rowNumber: number;
  status: ImportRowStatus;
  trackingCode?: string;
  shipmentId?: string;
  warehouseReceipt?: string;
  awbNumber?: string;
  messages: string[];
  changed?: boolean;
  weightBeforeLb?: string;
  weightAfterLb?: string;
  totalBeforeNio?: string;
  totalAfterNio?: string;
  paidBaseNio?: string;
  saldoFavorNio?: string;
  saldoPendienteNio?: string;
  incidentCreated?: boolean;
  recalculated?: boolean;
  reconciliationStatus?: string;
}

export interface ImportCargotrackResult {
  dryRun: boolean;
  summary: {
    total: number;
    nuevasGuias: number;
    conciliadas: number;
    discrepanciasPeso: number;
    errores: number;
  };
  rows: ImportRowResult[];
}

const TERMINAL_NO_RECALC: ShipmentStatus[] = ['ENTREGADO', 'ANULADO'];
type ImportDb = PrismaClient | Prisma.TransactionClient;

function normalizeDecimalText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\d+([.,]\d+)?$/.test(trimmed)) return null;
  return trimmed.replace(',', '.');
}

function parseWeightLb(raw: string | undefined): string | null {
  if (!raw) return null;
  const normalized = normalizeDecimalText(raw);
  if (!normalized) return null;
  try {
    const value = toDecimal(normalized);
    if (!value.isFinite() || !value.isPositive() || value.gt(5000)) return null;
    const rounded = roundHalfUp(value, 4);
    if (!rounded.isPositive()) return null;
    return rounded.toFixed(4);
  } catch {
    return null;
  }
}

function parseModality(raw: string | undefined): ServiceModality | null {
  if (!raw) return null;
  const normalized = raw.trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (['AIR', 'AEREO', 'AEREO'].includes(normalized)) return 'AIR';
  if (['MAR', 'MARITIMO'].includes(normalized)) return 'MAR';
  if (['NATIONAL', 'NACIONAL', 'NAC', 'LOCAL'].includes(normalized)) return 'NATIONAL';
  return null;
}

function parsePaymentMode(raw: string | undefined): PaymentMode | null {
  if (!raw) return 'FREIGHT_COLLECT';
  const normalized = raw.trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s-]+/g, '_');
  if (['PREPAID', 'PREPAGADO', 'FREIGHT_PREPAID'].includes(normalized)) return 'PREPAID';
  if (['CREDIT', 'CREDITO'].includes(normalized)) return 'CREDIT';
  if (['COD', 'CONTRA_ENTREGA'].includes(normalized)) return 'COD';
  if (['FREIGHT_COLLECT', 'POR_COBRAR', 'AL_DESTINO'].includes(normalized)) return 'FREIGHT_COLLECT';
  return null;
}

function deterministicUuid(seed: string): string {
  const hash = createHash('sha256').update(seed).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function normalizeIdentifier(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().toUpperCase();
  return value.length ? value : null;
}

function rowValues(row: ParsedManifestRow): Partial<Record<ManifestField, string>> {
  const normalized: Partial<Record<ManifestField, string>> = {};
  for (const [key, value] of Object.entries(row.values) as Array<[ManifestField, string | undefined]>) {
    if (value !== undefined) normalized[key] = value.trim();
  }
  return normalized;
}

interface ExistingShipment {
  id: string;
  trackingCode: string;
  branchId: string;
  status: ShipmentStatus;
  warehouseReceiptId: string | null;
  manifestId: string | null;
  carrierTracking: string | null;
  declaredWeightLb: Prisma.Decimal;
  verifiedWeightLb: Prisma.Decimal | null;
  tariffRateSnapshot: Prisma.Decimal | null;
  isTaxableSnapshot: boolean;
  discountPercent: Prisma.Decimal;
  specialFeeAmount: Prisma.Decimal;
  currency: string;
  exchangeRateUsed: Prisma.Decimal;
  discountAmountNio: Prisma.Decimal;
  discountAmountUsd: Prisma.Decimal;
  subtotalOriginal: Prisma.Decimal;
  taxOriginal: Prisma.Decimal;
  totalOriginal: Prisma.Decimal;
  totalBaseNio: Prisma.Decimal;
  paidBaseNio: Prisma.Decimal;
  reconciliationStatus: string;
  tariff?: { ratePerLb: Prisma.Decimal } | null;
  warehouseReceipt?: { id: string; number: string } | null;
  manifest?: { id: string; awbNumber: string } | null;
}

const existingInclude = {
  tariff: { select: { ratePerLb: true } },
  warehouseReceipt: { select: { id: true, number: true } },
  manifest: { select: { id: true, awbNumber: true } },
} satisfies Prisma.ShipmentInclude;

async function findExistingShipment(
  prisma: PrismaClient,
  values: Partial<Record<ManifestField, string>>,
  wrNumber: string | null,
): Promise<{ shipment: ExistingShipment | null; error?: string; message?: string }> {
  const trackingCode = normalizeIdentifier(values.trackingCode);
  const identifiers = [values.carrierTracking, values.packageNumber, values.labelNumber]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v));

  if (trackingCode) {
    const byTracking = await prisma.shipment.findUnique({ where: { trackingCode }, include: existingInclude });
    if (byTracking) return { shipment: byTracking };
    if (/^PJ-[A-Z]+-\d+$/i.test(trackingCode)) {
      return { shipment: null, error: 'GUIA_NO_EXISTE', message: `La guía ${trackingCode} no existe` };
    }
  }

  if (identifiers.length) {
    const matches = await prisma.shipment.findMany({
      where: {
        OR: identifiers.flatMap((identifier) => [
          { carrierTracking: { equals: identifier, mode: 'insensitive' } },
          { cargotrackRef: { equals: identifier, mode: 'insensitive' } },
          { trackingCode: { equals: identifier, mode: 'insensitive' } },
        ]),
      },
      include: existingInclude,
      take: 5,
    });
    if (matches.length > 1) {
      return { shipment: null, error: 'IDENTIFICADOR_AMBIGUO', message: 'El identificador coincide con más de una guía' };
    }
    if (matches.length === 1) return { shipment: matches[0] };
  }

  if (wrNumber && identifiers.length === 0) {
    const receipt = await prisma.warehouseReceipt.findUnique({
      where: { number: wrNumber },
      include: { shipments: { include: existingInclude } },
    });
    if (receipt && receipt.shipments.length === 1) {
      return { shipment: receipt.shipments[0] };
    }
    if (receipt && receipt.shipments.length > 1) {
      return {
        shipment: null,
        error: 'WR_AMBIGUO',
        message: `El recibo ${wrNumber} tiene ${receipt.shipments.length} guías; agregue tracking o package_number`,
      };
    }
  }

  // Also allow matching by the full tracking code when a row uses a non-PJ internal identifier.
  if (trackingCode) {
    const fallback = await prisma.shipment.findFirst({ where: { trackingCode: { equals: trackingCode, mode: 'insensitive' } }, include: existingInclude });
    if (fallback) return { shipment: fallback };
  }
  return { shipment: null };
}

async function ensureBranch(prisma: PrismaClient, branchId: string) {
  const branch = await prisma.branch.findUnique({ where: { id: branchId } });
  if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND');
  if (!branch.active) throw new HttpError(422, 'BRANCH_INACTIVE');
  return branch;
}

async function ensureWarehouseReceipt(prisma: ImportDb, number: string) {
  return prisma.warehouseReceipt.upsert({
    where: { number },
    create: { number, pieces: 0, grossWeight: '0' },
    update: {},
  });
}

async function recomputeWarehouseReceipt(prisma: ImportDb, receiptId: string) {
  const shipments = await prisma.shipment.findMany({
    where: { warehouseReceiptId: receiptId },
    select: { declaredWeightLb: true, verifiedWeightLb: true },
  });
  let totalWeight = toDecimal(0);
  for (const s of shipments) totalWeight = totalWeight.plus(s.verifiedWeightLb ?? s.declaredWeightLb);
  await prisma.warehouseReceipt.update({
    where: { id: receiptId },
    data: { pieces: shipments.length, grossWeight: roundHalfUp(totalWeight, 4).toFixed(4) },
  });
}

async function ensureManifest(prisma: ImportDb, awbNumber: string, modality: ServiceModality) {
  return prisma.manifest.upsert({
    where: { awbNumber },
    create: { awbNumber, modality, totalPieces: 0, totalWeight: '0' },
    update: {},
  });
}

async function recomputeManifest(prisma: ImportDb, manifestId: string) {
  const shipments = await prisma.shipment.findMany({
    where: { manifestId },
    select: { declaredWeightLb: true, verifiedWeightLb: true },
  });
  let totalWeight = toDecimal(0);
  for (const s of shipments) totalWeight = totalWeight.plus(s.verifiedWeightLb ?? s.declaredWeightLb);
  await prisma.manifest.update({
    where: { id: manifestId },
    data: { totalPieces: shipments.length, totalWeight: roundHalfUp(totalWeight, 4).toFixed(4) },
  });
}

function recalculateTotals(shipment: ExistingShipment, weightLb: string) {
  const rate = shipment.tariffRateSnapshot ?? shipment.tariff?.ratePerLb;
  if (!rate) throw new HttpError(422, 'TARIFF_RATE_SNAPSHOT_MISSING');
  const pricing = calculatePricing({
    weightLb,
    ratePerLb: rate.toString(),
    currency: shipment.currency as PricingCurrency,
    taxRate: '0.15',
    isTaxable: shipment.isTaxableSnapshot,
    isSpecialArticle: shipment.specialFeeAmount.gt(0),
    specialArticleFee: shipment.specialFeeAmount.toString(),
    discountPercent: shipment.discountPercent.toString(),
    exchangeRate: shipment.exchangeRateUsed.toString(),
  });
  const totalBaseNio = toDecimal(pricing.totalNio);
  const paid = toDecimal(shipment.paidBaseNio);
  return {
    discountAmountNio: pricing.discountAmountNio,
    discountAmountUsd: pricing.discountAmountUsd,
    subtotalOriginal: pricing.subtotalOriginal,
    taxOriginal: pricing.taxOriginal,
    totalOriginal: pricing.totalOriginal,
    totalBaseNio: pricing.totalNio,
    saldoFavorNio: paid.gt(totalBaseNio) ? paid.minus(totalBaseNio).toFixed(2) : '0.00',
    saldoPendienteNio: totalBaseNio.gt(paid) ? totalBaseNio.minus(paid).toFixed(2) : '0.00',
  };
}

async function attachReconciliation(
  prisma: ImportDb,
  shipment: ExistingShipment,
  wrNumber: string | null,
  awbNumber: string | null,
  actor: ImportActor,
  branchCode: string,
): Promise<{ warehouseReceiptId: string | null; manifestId: string | null; changed: boolean; messages: string[] }> {
  const messages: string[] = [];
  let warehouseReceiptId = shipment.warehouseReceiptId;
  let manifestId = shipment.manifestId;
  let changed = false;

  if (wrNumber && !warehouseReceiptId) {
    const receipt = await ensureWarehouseReceipt(prisma, wrNumber);
    warehouseReceiptId = receipt.id;
    changed = true;
    messages.push(`WR ${wrNumber} vinculado`);
  }
  if (awbNumber && !manifestId) {
    // The shipment modality is only needed for a brand-new Manifest; existing ones keep theirs.
    const modalityRow = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id }, select: { modality: true } });
    const manifest = await ensureManifest(prisma, awbNumber, modalityRow.modality);
    manifestId = manifest.id;
    changed = true;
    messages.push(`AWB ${awbNumber} vinculado`);
  }

  const reconciliationStatus = warehouseReceiptId && manifestId
    ? shipment.reconciliationStatus === 'PENDING_VALIDATION' || changed
      ? 'MATCHED'
      : shipment.reconciliationStatus
    : shipment.reconciliationStatus === 'PENDING_VALIDATION'
      ? 'PENDING_VALIDATION'
      : shipment.reconciliationStatus;

  if (changed || reconciliationStatus !== shipment.reconciliationStatus) {
    await prisma.shipment.update({
      where: { id: shipment.id },
      data: { warehouseReceiptId, manifestId, reconciliationStatus: reconciliationStatus as never },
    });
    if (changed) {
      await prisma.shipmentEvent.create({
        data: {
          shipmentId: shipment.id,
          fromStatus: shipment.status,
          toStatus: shipment.status,
          location: branchCode,
          notes: `Conciliación CSV: ${messages.join('; ') || 'sin cambios'}`,
          createdById: actor.userId,
        },
      });
      await writeAuditLog(prisma, {
        userId: actor.userId,
        action: 'SHIPMENT_RECONCILED',
        entityType: 'Shipment',
        entityId: shipment.id,
        metadata: { warehouseReceipt: wrNumber, awbNumber, reconciliationStatus },
      });
    }
    changed = true;
  }
  if (warehouseReceiptId) await recomputeWarehouseReceipt(prisma, warehouseReceiptId);
  if (manifestId) await recomputeManifest(prisma, manifestId);
  return { warehouseReceiptId, manifestId, changed, messages };
}

async function processExisting(
  prisma: PrismaClient,
  shipment: ExistingShipment,
  values: Partial<Record<ManifestField, string>>,
  weightLb: string,
  wrNumber: string | null,
  awbNumber: string | null,
  actor: ImportActor,
  dryRun: boolean,
): Promise<ImportRowResult> {
  if (dryRun) {
    return processExistingLocked(prisma, shipment, values, weightLb, wrNumber, awbNumber, actor, true);
  }
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Shipment" WHERE id = ${shipment.id} FOR UPDATE`;
    if (!locked.length) return { rowNumber: 0, status: 'ERROR', messages: ['Guía no encontrada'], changed: false };
    const fresh = await tx.shipment.findUniqueOrThrow({ where: { id: shipment.id }, include: existingInclude });
    return processExistingLocked(tx, fresh, values, weightLb, wrNumber, awbNumber, actor, false);
  });
}

async function processExistingLocked(
  prisma: ImportDb,
  shipment: ExistingShipment,
  values: Partial<Record<ManifestField, string>>,
  weightLb: string,
  wrNumber: string | null,
  awbNumber: string | null,
  actor: ImportActor,
  dryRun: boolean,
): Promise<ImportRowResult> {
  const result: ImportRowResult = {
    rowNumber: 0,
    status: 'CONCILIAR_INGRESO',
    trackingCode: shipment.trackingCode,
    shipmentId: shipment.id,
    warehouseReceipt: wrNumber ?? shipment.warehouseReceipt?.number ?? undefined,
    awbNumber: awbNumber ?? shipment.manifest?.awbNumber ?? undefined,
    messages: [],
  };
  if (!actor.branchIds.includes(shipment.branchId) && actor.role !== 'ADMIN') {
    return { rowNumber: 0, status: 'ERROR', messages: ['La guía pertenece a otra sucursal'], changed: false };
  }
  if (wrNumber && shipment.warehouseReceipt && shipment.warehouseReceipt.number !== wrNumber) {
    return { rowNumber: 0, status: 'ERROR', trackingCode: shipment.trackingCode, shipmentId: shipment.id, messages: [`WR ${wrNumber} no coincide con ${shipment.warehouseReceipt.number}`], changed: false };
  }
  if (awbNumber && shipment.manifest && shipment.manifest.awbNumber !== awbNumber) {
    return { rowNumber: 0, status: 'ERROR', trackingCode: shipment.trackingCode, shipmentId: shipment.id, messages: [`AWB ${awbNumber} no coincide con ${shipment.manifest.awbNumber}`], changed: false };
  }

  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: shipment.branchId }, select: { code: true } });
  const currentWeight = (shipment.verifiedWeightLb ?? shipment.declaredWeightLb).toFixed(4);
  const alreadySameVerified = shipment.verifiedWeightLb !== null && shipment.verifiedWeightLb.toFixed(4) === weightLb;
  const weightChanged = currentWeight !== weightLb && !alreadySameVerified;

  if (weightChanged) {
    if (TERMINAL_NO_RECALC.includes(shipment.status)) {
      const description = `CSV_WEIGHT_DISCREPANCY: ${shipment.trackingCode}: ${shipment.status}: ${currentWeight} -> ${weightLb}`;
      if (!dryRun) {
        const existingIncident = await prisma.shipmentIncident.findFirst({
          where: { shipmentId: shipment.id, description },
        });
        if (!existingIncident) {
          await prisma.shipmentIncident.create({
            data: {
              shipmentId: shipment.id,
              branchId: shipment.branchId,
              type: 'OTHER',
              status: 'OPEN',
              description,
              occurredAt: new Date(),
              reportedById: actor.userId,
            },
          });
        }
        result.incidentCreated = !existingIncident;
      }
      result.status = 'DISCREPANCIA_PESO';
      result.weightBeforeLb = currentWeight;
      result.weightAfterLb = weightLb;
      result.changed = !dryRun;
      result.recalculated = false;
      result.messages.push(`La guía está ${shipment.status}; no se recalcula, se registra incidente para ADMIN`);
      return result;
    }

    const totals = recalculateTotals(shipment, weightLb);
    result.status = 'DISCREPANCIA_PESO';
    result.weightBeforeLb = currentWeight;
    result.weightAfterLb = weightLb;
    result.totalBeforeNio = shipment.totalBaseNio.toFixed(2);
    result.totalAfterNio = totals.totalBaseNio;
    result.paidBaseNio = shipment.paidBaseNio.toFixed(2);
    result.saldoFavorNio = totals.saldoFavorNio;
    result.saldoPendienteNio = totals.saldoPendienteNio;
    result.recalculated = true;
    result.changed = true;
    result.messages.push(`Peso verificado actualizado de ${currentWeight} a ${weightLb} lb`);
    if (dryRun) return result;

    await prisma.shipment.update({
      where: { id: shipment.id },
      data: {
        verifiedWeightLb: weightLb,
        weightDifferenceLb: toDecimal(weightLb).minus(shipment.declaredWeightLb).toFixed(4),
        weightVerifiedAt: new Date(),
        weightVerifiedById: actor.userId,
        discountAmountNio: totals.discountAmountNio,
        discountAmountUsd: totals.discountAmountUsd,
        subtotalOriginal: totals.subtotalOriginal,
        taxOriginal: totals.taxOriginal,
        totalOriginal: totals.totalOriginal,
        totalBaseNio: totals.totalBaseNio,
      },
    });
    await prisma.shipmentEvent.create({
      data: {
        shipmentId: shipment.id,
        fromStatus: shipment.status,
        toStatus: shipment.status,
        location: branch.code,
        notes: `Peso verificado en bodega (CSV): ${weightLb} lb (antes ${currentWeight} lb)`,
        createdById: actor.userId,
      },
    });
    await writeAuditLog(prisma, {
      userId: actor.userId,
      action: 'SHIPMENT_WEIGHT_VERIFIED',
      entityType: 'Shipment',
      entityId: shipment.id,
      metadata: { declaredWeightLb: shipment.declaredWeightLb.toFixed(4), verifiedWeightLb: weightLb, totalBaseNio: totals.totalBaseNio },
    });
  }

  const refreshed = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id }, include: existingInclude });
  const attach = dryRun
    ? {
        changed: Boolean((wrNumber && !refreshed.warehouseReceiptId) || (awbNumber && !refreshed.manifestId)),
        messages: [],
      }
    : await attachReconciliation(prisma, refreshed, wrNumber, awbNumber, actor, branch.code);
  if (attach.changed) {
    result.changed = true;
    result.messages.push(...attach.messages);
  }
  if (!result.changed) result.messages.push('Sin cambios; la guía ya estaba conciliada');
  if (weightChanged) result.status = 'DISCREPANCIA_PESO';
  else result.status = 'CONCILIAR_INGRESO';
  return result;
}

async function processNew(
  prisma: PrismaClient,
  values: Partial<Record<ManifestField, string>>,
  weightLb: string | null,
  wrNumber: string | null,
  awbNumber: string | null,
  branchId: string,
  actor: ImportActor,
  dryRun: boolean,
  ipAddress?: string | null,
): Promise<ImportRowResult> {
  if (!weightLb) return { rowNumber: 0, status: 'ERROR', messages: ['Peso inválido; use libras con hasta 4 decimales (máximo 5000)'], changed: false };
  if (!awbNumber && !wrNumber && !values.carrierTracking && !values.packageNumber && !values.labelNumber) {
    return { rowNumber: 0, status: 'ERROR', messages: ['Fila sin identificador de paquete'], changed: false };
  }
  const modality = parseModality(values.modality);
  if (!modality) return { rowNumber: 0, status: 'ERROR', messages: ['Modalidad inválida; use AIR, MAR o NATIONAL'], changed: false };
  const tariff = await prisma.tariff.findFirst({ where: { modality, isActive: true }, orderBy: [{ updatedAt: 'desc' }] });
  if (!tariff) return { rowNumber: 0, status: 'ERROR', messages: [`No hay tarifa activa para ${modality}`], changed: false };

  let phone: string | null = null;
  if (values.customerPhone) {
    try {
      phone = normalizeNicaraguaPhone(values.customerPhone);
    } catch {
      return { rowNumber: 0, status: 'ERROR', messages: ['Teléfono de cliente inválido para Nicaragua'], changed: false };
    }
  }
  const description = values.description?.trim() || 'Paquete importado desde manifiesto de bodega';
  if (description.length < 3 || description.length > 300) {
    return { rowNumber: 0, status: 'ERROR', messages: ['Descripción inválida'], changed: false };
  }
  const paymentMode = parsePaymentMode(values.paymentMode);
  if (!paymentMode) return { rowNumber: 0, status: 'ERROR', messages: ['Modo de pago inválido; use PREPAID, CREDIT, COD o FREIGHT_COLLECT'], changed: false };
  const carrierTracking = values.carrierTracking?.trim() || values.packageNumber?.trim() || values.labelNumber?.trim() || null;
  const result: ImportRowResult = {
    rowNumber: 0,
    status: 'NUEVA_GUIA',
    warehouseReceipt: wrNumber ?? undefined,
    awbNumber: awbNumber ?? undefined,
    messages: ['Guía nueva creada desde CSV de bodega'],
    changed: true,
  };
  if (dryRun) return result;

  const customer = phone
    ? await upsertCustomer(prisma, { fullName: values.customerName?.trim() || `Cliente ${phone}`, phone }, actor.userId, ipAddress)
    : null;
  const seed = `cargotrack-import:${branchId}:${wrNumber ?? ''}:${awbNumber ?? ''}:${carrierTracking ?? ''}:${values.packageNumber ?? ''}:${values.labelNumber ?? ''}`;
  const created = await createShipment(
    prisma,
    {
      idempotencyKey: deterministicUuid(seed),
      branchId,
      customerId: customer?.customer.id ?? null,
      tariffId: tariff.id,
      weightLb,
      description,
      paymentMode,
      carrierTracking,
      warehouseReceipt: wrNumber
        ? { number: wrNumber, pieces: 1, grossWeightLb: weightLb, notes: 'Importado desde CSV de bodega' }
        : null,
    },
    actor.userId,
    ipAddress,
  );
  result.trackingCode = created.shipment.trackingCode;
  result.shipmentId = created.shipment.id;
  if (created.replayed) {
    result.status = 'CONCILIAR_INGRESO';
    result.messages = ['La guía ya existía para esta fila; no se duplicó'];
  }

  const fresh = await prisma.shipment.findUniqueOrThrow({ where: { id: created.shipment.id }, include: existingInclude });
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: branchId }, select: { code: true } });
  const attached = await attachReconciliation(prisma, fresh, wrNumber, awbNumber, actor, branch.code);
  result.reconciliationStatus = attached.warehouseReceiptId && attached.manifestId ? 'MATCHED' : 'PENDING_VALIDATION';
  if (!attached.warehouseReceiptId || !attached.manifestId) {
    await prisma.shipment.update({
      where: { id: fresh.id },
      data: { reconciliationStatus: result.reconciliationStatus as never },
    });
  }
  await writeAuditLog(prisma, {
    userId: actor.userId,
    action: 'SHIPMENT_IMPORTED',
    entityType: 'Shipment',
    entityId: fresh.id,
    metadata: { trackingCode: fresh.trackingCode, warehouseReceipt: wrNumber, awbNumber, weightLb },
    ipAddress,
  });
  return result;
}

export async function importCargotrackCsv(
  prisma: PrismaClient,
  input: ImportCargotrackInput,
  actor: ImportActor,
  ipAddress?: string | null,
): Promise<ImportCargotrackResult> {
  const branchId = input.branchId ?? actor.branchId;
  if (!actor.branchIds.includes(branchId) && actor.role !== 'ADMIN') {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  await ensureBranch(prisma, branchId);

  let parsed;
  try {
    parsed = parseManifestCsv(input.csv);
  } catch (error) {
    if (error instanceof ManifestCsvError) throw new HttpError(error.status, error.code);
    throw error;
  }
  const dryRun = Boolean(input.dryRun);
  const rows: ImportRowResult[] = [];

  for (const rawRow of parsed.rows) {
    const values = rowValues(rawRow);
    const wrNumber = normalizeIdentifier(values.warehouseReceipt);
    const awbNumber = normalizeIdentifier(values.awbNumber);
    const weightLb = parseWeightLb(values.weightLb);
    const base = (result: Omit<ImportRowResult, 'rowNumber'>): ImportRowResult => ({ ...result, rowNumber: rawRow.rowNumber });
    const identifierRe = /^[A-Z0-9-]{3,40}$/;

    if ((wrNumber && !identifierRe.test(wrNumber)) || (awbNumber && !identifierRe.test(awbNumber))) {
      rows.push(base({ status: 'ERROR', messages: ['WR o AWB con formato inválido'], changed: false }));
      continue;
    }
    if (rawRow.rawCellCount !== parsed.columnCount) {
      rows.push(base({ status: 'ERROR', messages: ['La fila tiene una cantidad de columnas distinta al encabezado'], changed: false }));
      continue;
    }
    if (!weightLb) {
      rows.push(base({ status: 'ERROR', messages: ['Peso inválido; use libras con hasta 4 decimales (máximo 5000)'], changed: false }));
      continue;
    }
    try {
      const match = await findExistingShipment(prisma, values, wrNumber);
      if (match.error) {
        rows.push(base({ status: 'ERROR', messages: [match.message ?? match.error], changed: false }));
        continue;
      }
      if (match.shipment) {
        rows.push(base(await processExisting(prisma, match.shipment, values, weightLb, wrNumber, awbNumber, actor, dryRun)));
      } else {
        rows.push(base(await processNew(prisma, values, weightLb, wrNumber, awbNumber, branchId, actor, dryRun, ipAddress)));
      }
    } catch (error) {
      if (error instanceof HttpError) {
        rows.push(base({ status: 'ERROR', messages: [`Error ${error.status}: ${error.code}`], changed: false }));
      } else if (error instanceof Error) {
        rows.push(base({ status: 'ERROR', messages: ['Error al procesar la fila'], changed: false }));
      } else {
        rows.push(base({ status: 'ERROR', messages: ['Error inesperado al procesar la fila'], changed: false }));
      }
    }
  }

  const summary = {
    total: rows.length,
    nuevasGuias: rows.filter((r) => r.status === 'NUEVA_GUIA').length,
    conciliadas: rows.filter((r) => r.status === 'CONCILIAR_INGRESO').length,
    discrepanciasPeso: rows.filter((r) => r.status === 'DISCREPANCIA_PESO').length,
    errores: rows.filter((r) => r.status === 'ERROR').length,
  };
  return { dryRun, summary, rows };
}

// Keep branch unused warning away when ensureBranch is only used for validation.
export const _ensureBranch = ensureBranch;
