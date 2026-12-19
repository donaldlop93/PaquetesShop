import type { PrismaClient, SystemSetting } from '@prisma/client';
import { writeAuditLog } from './audit.service.js';
import type { AuthContext } from '../types/express.js';

export function serializeSettings(settings: SystemSetting) {
  return {
    autoLockerEnabled: settings.autoLockerEnabled,
    cargotrackSyncEnabled: settings.cargotrackSyncEnabled,
    updatedById: settings.updatedById,
    updatedAt: settings.updatedAt.toISOString(),
  };
}

export async function getSettings(prisma: PrismaClient) {
  const existing = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
  if (existing) return existing;
  return prisma.systemSetting.create({ data: { id: 'default' } });
}

export async function updateSettings(
  prisma: PrismaClient,
  input: { autoLockerEnabled?: boolean; cargotrackSyncEnabled?: boolean },
  actor: AuthContext,
  ipAddress: string | null,
) {
  const current = await getSettings(prisma);
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.systemSetting.update({
      where: { id: 'default' },
      data: {
        ...(input.autoLockerEnabled !== undefined ? { autoLockerEnabled: input.autoLockerEnabled } : {}),
        ...(input.cargotrackSyncEnabled !== undefined ? { cargotrackSyncEnabled: input.cargotrackSyncEnabled } : {}),
        updatedById: actor.userId,
      },
    });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'SETTINGS_UPDATED',
      entityType: 'SystemSetting',
      entityId: row.id,
      metadata: {
        before: { autoLockerEnabled: current.autoLockerEnabled, cargotrackSyncEnabled: current.cargotrackSyncEnabled },
        after: { autoLockerEnabled: row.autoLockerEnabled, cargotrackSyncEnabled: row.cargotrackSyncEnabled },
      },
      ipAddress,
    });
    return row;
  });
  return updated;
}
