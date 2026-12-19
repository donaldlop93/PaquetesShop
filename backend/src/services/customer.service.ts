import { Prisma, type Customer, type PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import { roundHalfUp, toDecimal } from '../utils/decimal.js';
import { normalizeNicaraguaPhone } from '../utils/phone.js';
import { writeAuditLog } from './audit.service.js';

export interface CustomerBaseInput {
  fullName: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  fiscalName?: string | null;
  taxId?: string | null;
  nationalIdOrRuc?: string | null;
  fiscalAddress?: string | null;
  whatsappOptIn?: boolean;
}

export interface CreditInput {
  creditEnabled?: boolean;
  creditLimitNio?: string | number;
}

export interface UpsertCustomerInput extends CustomerBaseInput, CreditInput {}

export interface UpdateCustomerInput extends Partial<CustomerBaseInput>, CreditInput {}

export interface SerializedCustomer {
  id: string;
  code: string;
  fullName: string;
  fiscalName: string | null;
  taxId: string | null;
  fiscalAddress: string | null;
  nationalIdOrRuc: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  creditLimitNio: string;
  creditEnabled: boolean;
  whatsappOptIn: boolean;
  optInAt: string | null;
  whatsappOptOutAt: string | null;
  optInSource: string | null;
  createdAt: string;
  updatedAt: string;
}

function optionalText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function parseCreditLimit(value: string | number): string {
  try {
    const amount = roundHalfUp(toDecimal(value), 2);
    if (!amount.isFinite() || amount.isNegative() || amount.greaterThan('999999999999.99')) {
      throw new Error('out of range');
    }
    return amount.toFixed(2);
  } catch {
    throw new HttpError(422, 'INVALID_CREDIT_LIMIT');
  }
}

export function serializeCustomer(customer: Customer): SerializedCustomer {
  return {
    id: customer.id,
    code: customer.code,
    fullName: customer.fullName,
    fiscalName: customer.fiscalName,
    taxId: customer.taxId,
    fiscalAddress: customer.fiscalAddress,
    nationalIdOrRuc: customer.nationalIdOrRuc,
    phone: customer.phone,
    email: customer.email,
    address: customer.address,
    creditLimitNio: customer.creditLimitNio.toFixed(2),
    creditEnabled: customer.creditEnabled,
    whatsappOptIn: customer.whatsappOptIn,
    optInAt: customer.whatsappOptInAt?.toISOString() ?? null,
    whatsappOptOutAt: customer.whatsappOptOutAt?.toISOString() ?? null,
    optInSource: customer.optInSource,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

export async function upsertCustomer(
  prisma: PrismaClient,
  input: UpsertCustomerInput,
  userId: string,
  ipAddress?: string | null,
): Promise<{ customer: Customer; created: boolean }> {
  const phone = normalizeNicaraguaPhone(input.phone);
  const normalized = {
    fullName: input.fullName.trim(),
    email: optionalText(input.email),
    address: optionalText(input.address),
    fiscalName: optionalText(input.fiscalName),
    taxId: optionalText(input.taxId),
    nationalIdOrRuc: optionalText(input.nationalIdOrRuc),
    fiscalAddress: optionalText(input.fiscalAddress),
  };
  const creditLimit = input.creditLimitNio === undefined ? undefined : parseCreditLimit(input.creditLimitNio);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findUnique({ where: { phone } });
    if (existing) {
      const data: Prisma.CustomerUpdateInput = {};
      const changed: string[] = [];
      const fillable = ['email', 'address', 'fiscalName', 'taxId', 'nationalIdOrRuc', 'fiscalAddress'] as const;
      for (const field of fillable) {
        const incoming = normalized[field];
        if (existing[field] === null && incoming) {
          data[field] = incoming;
          changed.push(field);
        }
      }
      if (input.whatsappOptIn === true && !existing.whatsappOptIn) {
        data.whatsappOptIn = true;
        data.whatsappOptInAt = new Date();
        data.whatsappOptOutAt = null;
        data.optInSource = 'MOSTRADOR';
        changed.push('whatsappOptIn');
      }
      if (input.creditEnabled !== undefined && input.creditEnabled !== existing.creditEnabled) {
        data.creditEnabled = input.creditEnabled;
        changed.push('creditEnabled');
      }
      if (creditLimit !== undefined && creditLimit !== existing.creditLimitNio.toFixed(2)) {
        data.creditLimitNio = creditLimit;
        changed.push('creditLimitNio');
      }
      if (!changed.length) return { customer: existing, created: false };
      const customer = await tx.customer.update({ where: { id: existing.id }, data });
      await writeAuditLog(tx, {
        userId,
        action: 'CUSTOMER_UPDATED',
        entityType: 'Customer',
        entityId: customer.id,
        metadata: { code: customer.code, changedFields: changed },
        ipAddress,
      });
      return { customer, created: false };
    }

    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('customer-code'))::text AS lock`;
    let sequence = (await tx.customer.count()) + 1;
    let code = `CLI-${String(sequence).padStart(3, '0')}`;
    while (await tx.customer.findUnique({ where: { code }, select: { id: true } })) {
      sequence += 1;
      code = `CLI-${String(sequence).padStart(3, '0')}`;
    }
    const now = new Date();
    const optIn = input.whatsappOptIn === true;
    const customer = await tx.customer.create({
      data: {
        code,
        phone,
        fullName: normalized.fullName,
        email: normalized.email ?? null,
        address: normalized.address ?? null,
        fiscalName: normalized.fiscalName ?? null,
        taxId: normalized.taxId ?? null,
        nationalIdOrRuc: normalized.nationalIdOrRuc ?? null,
        fiscalAddress: normalized.fiscalAddress ?? null,
        creditEnabled: input.creditEnabled ?? false,
        creditLimitNio: creditLimit ?? '0',
        whatsappOptIn: optIn,
        whatsappOptInAt: optIn ? now : null,
        optInSource: optIn ? 'MOSTRADOR' : null,
      },
    });
    await writeAuditLog(tx, {
      userId,
      action: 'CUSTOMER_CREATED',
      entityType: 'Customer',
      entityId: customer.id,
      metadata: { code: customer.code },
      ipAddress,
    });
    return { customer, created: true };
  });
}

export async function getCustomer(prisma: PrismaClient, id: string): Promise<Customer> {
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');
  return customer;
}

export async function listCustomers(prisma: PrismaClient, search?: string): Promise<Customer[]> {
  const term = search?.trim();
  if (!term) {
    return prisma.customer.findMany({ orderBy: { code: 'asc' }, take: 50 });
  }
  const digits = term.replace(/\D+/g, '');
  const phoneTerm = /^\d{8}$/.test(digits) ? `505${digits}` : digits.length >= 3 ? digits : null;
  const conditions: Prisma.CustomerWhereInput[] = [
    { code: { contains: term, mode: 'insensitive' } },
    { fullName: { contains: term, mode: 'insensitive' } },
    { fiscalName: { contains: term, mode: 'insensitive' } },
    { nationalIdOrRuc: { contains: term, mode: 'insensitive' } },
  ];
  if (phoneTerm) conditions.push({ phone: { contains: phoneTerm } });
  return prisma.customer.findMany({
    where: { OR: conditions },
    orderBy: { code: 'asc' },
    take: 50,
  });
}

export async function updateCustomer(
  prisma: PrismaClient,
  id: string,
  input: UpdateCustomerInput,
  userId: string,
  ipAddress?: string | null,
): Promise<Customer> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findUnique({ where: { id } });
    if (!existing) throw new HttpError(404, 'CUSTOMER_NOT_FOUND');

    const data: Prisma.CustomerUpdateInput = {};
    const changed: string[] = [];

    if (input.phone !== undefined) {
      const phone = normalizeNicaraguaPhone(input.phone);
      if (phone !== existing.phone) {
        const duplicate = await tx.customer.findUnique({ where: { phone }, select: { id: true } });
        if (duplicate && duplicate.id !== id) throw new HttpError(409, 'PHONE_CONFLICT');
        data.phone = phone;
        changed.push('phone');
      }
    }
    if (input.fullName !== undefined && input.fullName.trim() !== existing.fullName) {
      data.fullName = input.fullName.trim();
      changed.push('fullName');
    }
    for (const field of ['email', 'address', 'fiscalName', 'taxId', 'nationalIdOrRuc', 'fiscalAddress'] as const) {
      if (input[field] === undefined) continue;
      const value = optionalText(input[field]) ?? null;
      if (value !== existing[field]) {
        data[field] = value;
        changed.push(field);
      }
    }
    if (input.whatsappOptIn !== undefined && input.whatsappOptIn !== existing.whatsappOptIn) {
      data.whatsappOptIn = input.whatsappOptIn;
      if (input.whatsappOptIn) {
        data.whatsappOptInAt = existing.whatsappOptInAt ?? new Date();
        data.whatsappOptOutAt = null;
        data.optInSource = 'MOSTRADOR';
      } else {
        data.whatsappOptOutAt = new Date();
      }
      changed.push('whatsappOptIn');
    }
    if (input.creditEnabled !== undefined && input.creditEnabled !== existing.creditEnabled) {
      data.creditEnabled = input.creditEnabled;
      changed.push('creditEnabled');
    }
    if (input.creditLimitNio !== undefined) {
      const creditLimit = parseCreditLimit(input.creditLimitNio);
      if (creditLimit !== existing.creditLimitNio.toFixed(2)) {
        data.creditLimitNio = creditLimit;
        changed.push('creditLimitNio');
      }
    }
    if (!changed.length) return existing;

    const customer = await tx.customer.update({ where: { id }, data });
    await writeAuditLog(tx, {
      userId,
      action: 'CUSTOMER_UPDATED',
      entityType: 'Customer',
      entityId: customer.id,
      metadata: { code: customer.code, changedFields: changed },
      ipAddress,
    });
    return customer;
  });
}
