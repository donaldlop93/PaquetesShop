import type { LockerRequest, PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { normalizeNicaraguaPhone } from '../utils/phone.js';
import { writeAuditLog } from './audit.service.js';
import { getSettings } from './settings.service.js';

export interface LockerRequestInput {
  fullName: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
}

export function serializeLockerRequest(row: LockerRequest) {
  return {
    id: row.id,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    address: row.address,
    notes: row.notes,
    status: row.status,
    boxNumber: row.boxNumber,
    customerId: row.customerId,
    processedById: row.processedById,
    processedAt: row.processedAt ? row.processedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createPublicLockerRequest(prisma: PrismaClient, input: LockerRequestInput) {
  const phone = normalizeNicaraguaPhone(input.phone);
  const settings = await getSettings(prisma);
  const duplicate = await prisma.lockerRequest.findFirst({
    where: { phone, status: { in: ['PENDING_REVIEW', 'PENDING_PROVIDER'] }, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
  });
  if (duplicate) return { request: duplicate, duplicated: true };
  const request = await prisma.lockerRequest.create({
    data: {
      fullName: input.fullName.trim(),
      phone,
      email: input.email?.trim() || null,
      address: input.address?.trim() || null,
      notes: input.notes?.trim() || null,
      status: settings.autoLockerEnabled ? 'PENDING_PROVIDER' : 'PENDING_REVIEW',
    },
  });
  return { request, duplicated: false };
}

export async function listLockerRequests(
  prisma: PrismaClient,
  query: { status?: string; limit?: number } = {},
) {
  return prisma.lockerRequest.findMany({
    where: query.status ? { status: query.status } : {},
    orderBy: { createdAt: 'desc' },
    take: Math.min(query.limit ?? 100, 200),
  });
}

export async function updateLockerRequestStatus(
  prisma: PrismaClient,
  id: string,
  input: { status: 'ASSIGNED' | 'REJECTED' | 'PENDING_REVIEW'; boxNumber?: string | null; customerId?: string | null },
  actor: AuthContext,
  ipAddress: string | null,
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.lockerRequest.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, 'LOCKER_REQUEST_NOT_FOUND');
    if (existing.status === 'ASSIGNED' && input.status !== 'ASSIGNED') {
      throw new HttpError(409, 'LOCKER_REQUEST_ALREADY_PROCESSED');
    }
    const updated = await tx.lockerRequest.update({
      where: { id },
      data: {
        status: input.status,
        ...(input.boxNumber !== undefined ? { boxNumber: input.boxNumber?.trim() || null } : {}),
        ...(input.customerId !== undefined ? { customerId: input.customerId?.trim() || null } : {}),
        processedById: actor.userId,
        processedAt: new Date(),
      },
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'LOCKER_REQUEST_UPDATED',
      entityType: 'LockerRequest',
      entityId: id,
      metadata: { before: existing.status, after: updated.status, boxNumber: updated.boxNumber },
      ipAddress,
    });
    return updated;
  });
}
