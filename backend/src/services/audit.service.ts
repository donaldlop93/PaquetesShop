import type { Prisma, PrismaClient } from '@prisma/client';

type AuditDb = PrismaClient | Prisma.TransactionClient;

export interface AuditLogInput {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

export async function writeAuditLog(db: AuditDb, input: AuditLogInput): Promise<void> {
  const client = db as Prisma.TransactionClient;
  await client.auditLog.create({
    data: {
      userId: input.userId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      metadata: input.metadata,
      ipAddress: input.ipAddress ?? null,
    },
  });
}
