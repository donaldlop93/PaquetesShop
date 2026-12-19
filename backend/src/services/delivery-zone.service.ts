import type { DeliveryZone, Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { writeAuditLog } from './audit.service.js';

export interface DeliveryZoneInput {
  branchId: string;
  name: string;
  feeNio: string | number;
  active?: boolean;
}

export interface DeliveryZoneUpdateInput {
  name?: string;
  feeNio?: string | number;
  active?: boolean;
}

function parseFee(value: string | number): string {
  try {
    const fee = roundHalfUp(toDecimal(value), 2);
    if (!fee.isFinite() || fee.lt(0) || fee.gt('999999999999.99')) throw new Error('range');
    return fee.toFixed(2);
  } catch {
    throw new HttpError(422, 'INVALID_DELIVERY_FEE');
  }
}

export function serializeDeliveryZone(zone: DeliveryZone) {
  return {
    id: zone.id,
    branchId: zone.branchId,
    name: zone.name,
    feeNio: zone.feeNio.toFixed(2),
    active: zone.active,
    createdAt: zone.createdAt.toISOString(),
    updatedAt: zone.updatedAt.toISOString(),
  };
}

export async function listDeliveryZones(
  prisma: PrismaClient,
  input: { branchId?: string; allowedBranchIds?: string[]; includeInactive?: boolean },
) {
  if (input.branchId && input.allowedBranchIds && !input.allowedBranchIds.includes(input.branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const where: Prisma.DeliveryZoneWhereInput = {
    ...(input.branchId ? { branchId: input.branchId } : input.allowedBranchIds ? { branchId: { in: input.allowedBranchIds } } : {}),
    ...(input.includeInactive ? {} : { active: true }),
  };
  return prisma.deliveryZone.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
}

export async function createDeliveryZone(
  prisma: PrismaClient,
  input: DeliveryZoneInput,
  actor: { userId: string; ipAddress?: string | null },
) {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new HttpError(400, 'VALIDATION_ERROR');
  const feeNio = parseFee(input.feeNio);
  try {
    return await prisma.$transaction(async (tx) => {
      const zone = await tx.deliveryZone.create({
        data: { branchId: input.branchId, name, feeNio, active: input.active ?? true },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'DELIVERY_ZONE_CREATED',
        entityType: 'DeliveryZone',
        entityId: zone.id,
        metadata: { branchId: zone.branchId, name: zone.name, feeNio },
        ipAddress: actor.ipAddress,
      });
      return zone;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if ((error as { code?: string }).code === 'P2002') throw new HttpError(409, 'DELIVERY_ZONE_CONFLICT');
    throw error;
  }
}

export async function updateDeliveryZone(
  prisma: PrismaClient,
  zoneId: string,
  input: DeliveryZoneUpdateInput,
  actor: { userId: string; ipAddress?: string | null },
) {
  const existing = await prisma.deliveryZone.findUnique({ where: { id: zoneId } });
  if (!existing) throw new HttpError(404, 'DELIVERY_ZONE_NOT_FOUND');
  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (name.length < 2 || name.length > 80) throw new HttpError(400, 'VALIDATION_ERROR');
  const feeNio = input.feeNio !== undefined ? parseFee(input.feeNio) : existing.feeNio.toFixed(2);
  try {
    return await prisma.$transaction(async (tx) => {
      const zone = await tx.deliveryZone.update({
        where: { id: zoneId },
        data: { name, feeNio, ...(input.active !== undefined ? { active: input.active } : {}) },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'DELIVERY_ZONE_UPDATED',
        entityType: 'DeliveryZone',
        entityId: zone.id,
        metadata: { changes: { name: input.name !== undefined ? name : undefined, feeNio: input.feeNio !== undefined ? feeNio : undefined, active: input.active } },
        ipAddress: actor.ipAddress,
      });
      return zone;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if ((error as { code?: string }).code === 'P2002') throw new HttpError(409, 'DELIVERY_ZONE_CONFLICT');
    throw error;
  }
}

export async function resolveActiveZone(tx: Prisma.TransactionClient, zoneId: string, branchId: string) {
  const zone = await tx.deliveryZone.findUnique({ where: { id: zoneId } });
  if (!zone) throw new HttpError(404, 'DELIVERY_ZONE_NOT_FOUND');
  if (!zone.active) throw new HttpError(422, 'DELIVERY_ZONE_INACTIVE');
  if (zone.branchId !== branchId) throw new HttpError(422, 'DELIVERY_ZONE_BRANCH_MISMATCH');
  return zone;
}
