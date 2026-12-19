import type { ErrandStatus, ErrandType, Prisma, PrismaClient, UserRole } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { postJournalEntryInTransaction, type JournalLineInput } from './accounting.service.js';
import { writeAuditLog } from './audit.service.js';
import { nicaraguaToday } from '../utils/accounting-date.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';

export const errandInclude = {
  branch: { select: { id: true, code: true, name: true } },
  courier: { include: { user: { select: { id: true, fullName: true } } } },
} satisfies Prisma.GeneralErrandInclude;

export type ErrandDetail = Prisma.GeneralErrandGetPayload<{ include: typeof errandInclude }>;

function parseMoney(value: string | undefined, field: string) {
  if (value === undefined) return toDecimal(0);
  const decimal = toDecimal(value);
  if (decimal.isNaN() || decimal.lt(0)) throw new HttpError(400, 'VALIDATION_ERROR');
  if (decimal.decimalPlaces() > 2) throw new HttpError(400, 'VALIDATION_ERROR');
  if (decimal.gt('999999999999.99')) throw new HttpError(400, 'VALIDATION_ERROR');
  return roundHalfUp(decimal, 2);
}

async function advanceEntryIds(prisma: PrismaClient, errandIds: string[]) {
  const entries = await prisma.journalEntry.findMany({
    where: { sourceModule: 'ERRAND_ADVANCE', sourceId: { in: errandIds } },
    select: { id: true, sourceId: true },
  });
  return new Map(entries.map((entry) => [entry.sourceId, entry.id]));
}

export function serializeErrand(errand: ErrandDetail, advanceJournalEntryId: string | null = null) {
  return {
    id: errand.id,
    errandCode: errand.errandCode,
    branchId: errand.branchId,
    branch: errand.branch,
    courier: {
      id: errand.courier.id,
      userId: errand.courier.userId,
      fullName: errand.courier.user.fullName,
      vehiclePlate: errand.courier.vehiclePlate,
    },
    type: errand.type,
    requesterName: errand.requesterName,
    requesterPhone: errand.requesterPhone,
    pickupAddress: errand.pickupAddress,
    dropoffAddress: errand.dropoffAddress,
    description: errand.description,
    purchaseAdvanceNio: errand.purchaseAdvanceNio.toFixed(2),
    serviceFeeNio: errand.serviceFeeNio.toFixed(2),
    isInternalCompany: errand.isInternalCompany,
    status: errand.status,
    completionLat: errand.completionLat !== null ? errand.completionLat.toFixed(7) : null,
    completionLng: errand.completionLng !== null ? errand.completionLng.toFixed(7) : null,
    proofPhotoUrl: errand.proofPhotoUrl,
    completionNotes: errand.completionNotes,
    journalEntryId: errand.journalEntryId,
    advanceJournalEntryId,
    createdById: errand.createdById,
    createdAt: errand.createdAt.toISOString(),
    completedAt: errand.completedAt?.toISOString() ?? null,
  };
}

export interface CreateErrandInput {
  branchId: string;
  courierId: string;
  type: ErrandType;
  requesterName: string;
  requesterPhone?: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  description: string;
  purchaseAdvanceNio?: string;
  serviceFeeNio?: string;
  isInternalCompany?: boolean;
}

export async function createErrand(
  prisma: PrismaClient,
  input: CreateErrandInput,
  actor: { userId: string; ipAddress?: string | null },
) {
  const advance = parseMoney(input.purchaseAdvanceNio, 'purchaseAdvanceNio');
  const fee = parseMoney(input.serviceFeeNio, 'serviceFeeNio');
  const isInternalCompany = input.isInternalCompany === true;
  if (isInternalCompany && fee.gt(0)) throw new HttpError(422, 'INTERNAL_ERRAND_FEE_NOT_ALLOWED');

  return prisma.$transaction(async (tx) => {
    const branch = await tx.branch.findUnique({ where: { id: input.branchId } });
    if (!branch || !branch.active) throw new HttpError(404, 'BRANCH_NOT_FOUND');

    const courier = await tx.employeeProfile.findUnique({ where: { id: input.courierId }, include: { user: true } });
    if (!courier || !courier.isCourier || !courier.user.isActive) throw new HttpError(422, 'COURIER_INVALID');
    if (courier.branchId !== input.branchId) throw new HttpError(422, 'COURIER_BRANCH_MISMATCH');

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`errand-code:${nicaraguaToday().slice(0, 4)}`}))::text AS lock`;
    const year = nicaraguaToday().slice(0, 4);
    const prefix = `MND-${year}-`;
    let errandCode = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const last = await tx.generalErrand.findFirst({
        where: { errandCode: { startsWith: prefix } },
        orderBy: { errandCode: 'desc' },
        select: { errandCode: true },
      });
      const next = last ? Number(last.errandCode.slice(prefix.length)) + 1 : 1;
      const candidate = `${prefix}${String(next).padStart(5, '0')}`;
      const exists = await tx.generalErrand.findUnique({ where: { errandCode: candidate }, select: { id: true } });
      if (!exists) {
        errandCode = candidate;
        break;
      }
    }
    if (!errandCode) throw new HttpError(409, 'ERRAND_CODE_EXHAUSTED');

    const errand = await tx.generalErrand.create({
      data: {
        errandCode,
        branchId: input.branchId,
        courierId: input.courierId,
        type: input.type,
        requesterName: input.requesterName.trim(),
        requesterPhone: input.requesterPhone?.trim() || null,
        pickupAddress: input.pickupAddress.trim(),
        dropoffAddress: input.dropoffAddress.trim(),
        description: input.description.trim(),
        purchaseAdvanceNio: advance.toFixed(2),
        serviceFeeNio: fee.toFixed(2),
        isInternalCompany,
        status: 'ASIGNADO',
        createdById: actor.userId,
      },
      include: errandInclude,
    });

    let advanceJournalEntryId: string | null = null;
    if (advance.gt(0)) {
      const entry = await postJournalEntryInTransaction(tx, {
        entryDate: nicaraguaToday(),
        branchId: errand.branchId,
        description: `Fondo de terceros mandado ${errandCode}`,
        sourceModule: 'ERRAND_ADVANCE',
        sourceId: errand.id,
        createdById: actor.userId,
        lines: [
          {
            accountCode: '1103.02',
            debitBase: advance.toFixed(2),
            employeeId: courier.id,
            memo: `Anticipo mandado ${errandCode}`,
          },
          {
            accountCode: '2103.02',
            creditBase: advance.toFixed(2),
            memo: `Fondo de terceros ${errandCode}`,
          },
        ],
      });
      advanceJournalEntryId = entry.id;
      await tx.employeeReceivable.create({
        data: {
          employeeId: courier.id,
          branchId: errand.branchId,
          sourceType: 'ERRAND_ADVANCE',
          generalErrandId: errand.id,
          amountNio: advance.toFixed(2),
          status: 'OPEN',
          originJournalEntryId: entry.id,
          notes: `Fondo de terceros mandado ${errandCode}`,
        },
      });
    }

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'ERRAND_CREATED',
      entityType: 'GeneralErrand',
      entityId: errand.id,
      metadata: { errandCode, type: errand.type, courierId: errand.courierId, advanceJournalEntryId },
      ipAddress: actor.ipAddress,
    });

    return serializeErrand(errand, advanceJournalEntryId);
  });
}

export interface CompleteErrandInput {
  completionLat: number;
  completionLng: number;
  proofPhotoUrl?: string | null;
  completionNotes?: string | null;
}

export async function completeErrand(
  prisma: PrismaClient,
  errandId: string,
  input: CompleteErrandInput,
  actor: { userId: string; role: UserRole; ipAddress?: string | null },
) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "GeneralErrand" WHERE "id" = ${errandId} FOR UPDATE`;
    if (!locked.length) throw new HttpError(404, 'ERRAND_NOT_FOUND');

    const errand = await tx.generalErrand.findUnique({ where: { id: errandId }, include: errandInclude });
    if (!errand) throw new HttpError(404, 'ERRAND_NOT_FOUND');

    if (actor.role === 'REPARTIDOR' && errand.courier.userId !== actor.userId) {
      throw new HttpError(403, 'ERRAND_FORBIDDEN');
    }
    if (errand.status === 'ANULADO') throw new HttpError(409, 'ERRAND_CANCELLED');

    const advanceMap = await advanceEntryIds(tx as unknown as PrismaClient, [errand.id]);
    const advanceJournalEntryId = advanceMap.get(errand.id) ?? null;

    if (errand.status === 'COMPLETADO') {
      return { errand: serializeErrand(errand, advanceJournalEntryId), replayed: true };
    }

    const advance = roundHalfUp(toDecimal(errand.purchaseAdvanceNio), 2);
    const fee = roundHalfUp(toDecimal(errand.serviceFeeNio), 2);
    const lines: JournalLineInput[] = [];
    if (advance.gt(0)) {
      lines.push(
        { accountCode: '2103.02', debitBase: advance.toFixed(2), memo: `Rendición fondo de terceros ${errand.errandCode}` },
        { accountCode: '1103.02', creditBase: advance.toFixed(2), employeeId: errand.courierId, memo: `Liquidación anticipo ${errand.errandCode}` },
      );
    }
    if (fee.gt(0)) {
      lines.push(
        { accountCode: '1101.01', debitBase: fee.toFixed(2), memo: `Tarifa mandado ${errand.errandCode}` },
        { accountCode: '4101.04', creditBase: fee.toFixed(2), memo: `Ingreso mandado ${errand.errandCode}` },
      );
    }

    let journalEntryId: string | null = null;
    if (lines.length >= 2) {
      const entry = await postJournalEntryInTransaction(tx, {
        entryDate: nicaraguaToday(),
        branchId: errand.branchId,
        description: `Cierre de mandado ${errand.errandCode} · ${errand.requesterName}`,
        sourceModule: 'ERRAND',
        sourceId: errand.id,
        createdById: actor.userId,
        lines,
      });
      journalEntryId = entry.id;
      if (advance.gt(0)) {
        await tx.employeeReceivable.updateMany({
          where: { generalErrandId: errand.id, sourceType: 'ERRAND_ADVANCE', status: 'OPEN' },
          data: {
            status: 'SETTLED',
            settlementJournalEntryId: entry.id,
            settledMethod: 'ERRAND_RENDITION',
            settledAt: new Date(),
          },
        });
      }
    }

    const updated = await tx.generalErrand.update({
      where: { id: errand.id },
      data: {
        status: 'COMPLETADO',
        completedAt: new Date(),
        completionLat: input.completionLat.toFixed(7),
        completionLng: input.completionLng.toFixed(7),
        proofPhotoUrl: input.proofPhotoUrl?.trim() || null,
        completionNotes: input.completionNotes?.trim() || null,
        journalEntryId,
      },
      include: errandInclude,
    });

    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'ERRAND_COMPLETED',
      entityType: 'GeneralErrand',
      entityId: errand.id,
      metadata: { errandCode: errand.errandCode, journalEntryId, advanceJournalEntryId },
      ipAddress: actor.ipAddress,
    });

    return { errand: serializeErrand(updated, advanceJournalEntryId), replayed: false };
  });
}

export interface ListErrandsFilters {
  branchId?: string;
  status?: ErrandStatus;
  courierId?: string;
  allowedBranchIds?: string[];
  courierUserId?: string;
}

export async function listErrands(prisma: PrismaClient, filters: ListErrandsFilters) {
  const where: Prisma.GeneralErrandWhereInput = {};
  if (filters.branchId) where.branchId = filters.branchId;
  if (filters.allowedBranchIds) {
    if (where.branchId && typeof where.branchId === 'string') {
      if (!filters.allowedBranchIds.includes(where.branchId)) return [];
    } else {
      where.branchId = { in: filters.allowedBranchIds };
    }
  }
  if (filters.status) where.status = filters.status;
  if (filters.courierId) where.courierId = filters.courierId;
  if (filters.courierUserId) {
    const employee = await prisma.employeeProfile.findUnique({ where: { userId: filters.courierUserId }, select: { id: true } });
    if (!employee) return [];
    where.courierId = employee.id;
  }

  const errands = await prisma.generalErrand.findMany({
    where,
    include: errandInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 200,
  });
  const entries = await advanceEntryIds(prisma, errands.map((errand) => errand.id));
  return errands.map((errand) => serializeErrand(errand, entries.get(errand.id) ?? null));
}

export async function getErrand(prisma: PrismaClient, errandId: string) {
  const errand = await prisma.generalErrand.findUnique({ where: { id: errandId }, include: errandInclude });
  if (!errand) throw new HttpError(404, 'ERRAND_NOT_FOUND');
  const entries = await advanceEntryIds(prisma, [errand.id]);
  return serializeErrand(errand, entries.get(errand.id) ?? null);
}
