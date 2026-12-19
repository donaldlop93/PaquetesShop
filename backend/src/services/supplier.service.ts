import { Prisma, type Currency, type PrismaClient, type Supplier } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { writeAuditLog } from './audit.service.js';

export interface CreateSupplierInput {
  code: string;
  name: string;
  rucOrEin?: string | null;
  currency?: Currency;
  phone?: string | null;
}

export interface UpdateSupplierInput {
  name?: string;
  rucOrEin?: string | null;
  currency?: Currency;
  phone?: string | null;
}

export interface ListSuppliersInput {
  q?: string;
}

export function serializeSupplier(supplier: Supplier) {
  return {
    id: supplier.id,
    code: supplier.code,
    name: supplier.name,
    rucOrEin: supplier.rucOrEin,
    currency: supplier.currency,
    phone: supplier.phone,
    createdAt: supplier.createdAt.toISOString(),
  };
}

function optionalText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function createSupplier(
  prisma: PrismaClient,
  input: CreateSupplierInput,
  actor: AuthContext,
  ipAddress?: string | null,
): Promise<Supplier> {
  const code = normalizeCode(input.code);
  const name = input.name.trim();
  const rucOrEin = optionalText(input.rucOrEin) ?? null;
  const phone = optionalText(input.phone) ?? null;
  const currency: Currency = input.currency ?? 'USD';

  try {
    return await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.create({
        data: { code, name, rucOrEin, currency, phone },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'SUPPLIER_CREATED',
        entityType: 'Supplier',
        entityId: supplier.id,
        metadata: { code: supplier.code, name: supplier.name, currency: supplier.currency },
        ipAddress: ipAddress ?? null,
      });
      return supplier;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new HttpError(409, 'SUPPLIER_CODE_EXISTS');
    throw error;
  }
}

export async function updateSupplier(
  prisma: PrismaClient,
  id: string,
  input: UpdateSupplierInput,
  actor: AuthContext,
  ipAddress?: string | null,
): Promise<Supplier> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.supplier.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, 'SUPPLIER_NOT_FOUND');

    const data: Prisma.SupplierUpdateInput = {};
    const changed: string[] = [];

    if (input.name !== undefined) {
      const name = input.name.trim();
      if (name !== existing.name) {
        data.name = name;
        changed.push('name');
      }
    }
    for (const field of ['rucOrEin', 'phone'] as const) {
      if (input[field] === undefined) continue;
      const value = optionalText(input[field]) ?? null;
      if (value !== existing[field]) {
        data[field] = value;
        changed.push(field);
      }
    }
    if (input.currency !== undefined && input.currency !== existing.currency) {
      data.currency = input.currency;
      changed.push('currency');
    }
    if (!changed.length) return existing;

    const updated = await tx.supplier.update({ where: { id }, data });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'SUPPLIER_UPDATED',
      entityType: 'Supplier',
      entityId: updated.id,
      metadata: { code: updated.code, changedFields: changed },
      ipAddress: ipAddress ?? null,
    });
    return updated;
  });
}

export async function listSuppliers(prisma: PrismaClient, query: ListSuppliersInput) {
  const term = query.q?.trim();
  const where: Prisma.SupplierWhereInput = term
    ? {
        OR: [
          { code: { contains: term, mode: 'insensitive' } },
          { name: { contains: term, mode: 'insensitive' } },
        ],
      }
    : {};
  const rows = await prisma.supplier.findMany({
    where,
    orderBy: [{ name: 'asc' }, { code: 'asc' }],
    take: 200,
  });
  return { suppliers: rows.map(serializeSupplier) };
}
