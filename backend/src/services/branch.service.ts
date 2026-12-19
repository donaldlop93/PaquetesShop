import { Prisma, type Branch, type PrismaClient } from '@prisma/client';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { writeAuditLog } from './audit.service.js';

export interface BranchCreateInput {
  code: string;
  name: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM?: number;
  isMain?: boolean;
}

export type BranchUpdateInput = Partial<BranchCreateInput> & { active?: boolean };

export function serializeBranch(branch: Branch) {
  return {
    id: branch.id,
    code: branch.code,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    latitude: Number(branch.latitude),
    longitude: Number(branch.longitude),
    geofenceRadiusM: branch.geofenceRadiusM,
    active: branch.active,
    isMain: branch.isMain,
  };
}

const orderBy: Prisma.BranchOrderByWithRelationInput[] = [{ isMain: 'desc' }, { code: 'asc' }];

export async function listBranches(prisma: PrismaClient, auth: AuthContext): Promise<Branch[]> {
  if (auth.role === 'ADMIN') {
    return prisma.branch.findMany({ orderBy });
  }
  return prisma.branch.findMany({
    where: { id: { in: auth.branchIds } },
    orderBy,
  });
}

export async function getBranch(prisma: PrismaClient, auth: AuthContext, id: string): Promise<Branch> {
  if (auth.role !== 'ADMIN' && !auth.branchIds.includes(id)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
  const branch = await prisma.branch.findUnique({ where: { id } });
  if (!branch) throw new HttpError(404, 'BRANCH_NOT_FOUND');
  return branch;
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function createBranch(
  prisma: PrismaClient,
  input: BranchCreateInput,
  actor: AuthContext,
): Promise<Branch> {
  try {
    return await prisma.$transaction(async (tx) => {
      if (input.isMain) {
        await tx.branch.updateMany({ where: { isMain: true }, data: { isMain: false } });
      }
      const branch = await tx.branch.create({
        data: {
          code: input.code,
          name: input.name,
          address: input.address,
          phone: input.phone,
          latitude: input.latitude,
          longitude: input.longitude,
          geofenceRadiusM: input.geofenceRadiusM ?? 120,
          isMain: input.isMain ?? false,
          active: true,
        },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'BRANCH_CREATED',
        entityType: 'Branch',
        entityId: branch.id,
        metadata: { code: branch.code, isMain: branch.isMain },
      });
      return branch;
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new HttpError(409, 'BRANCH_CODE_CONFLICT');
    throw error;
  }
}

export async function updateBranch(
  prisma: PrismaClient,
  id: string,
  input: BranchUpdateInput,
  actor: AuthContext,
): Promise<Branch> {
  try {
    return await prisma.$transaction(async (tx) => {
      const current = await tx.branch.findUnique({ where: { id } });
      if (!current) throw new HttpError(404, 'BRANCH_NOT_FOUND');

      const nextIsMain = input.isMain ?? current.isMain;
      const nextActive = input.active ?? current.active;

      if (current.isMain && input.isMain === false) {
        throw new HttpError(422, 'MAIN_BRANCH_REQUIRED');
      }
      if (nextIsMain && !nextActive) {
        throw new HttpError(422, 'MAIN_BRANCH_REQUIRED');
      }

      if (input.isMain === true) {
        await tx.branch.updateMany({
          where: { isMain: true, id: { not: id } },
          data: { isMain: false },
        });
      }

      const updated = await tx.branch.update({
        where: { id },
        data: {
          ...(input.code !== undefined ? { code: input.code } : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
          ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
          ...(input.geofenceRadiusM !== undefined ? { geofenceRadiusM: input.geofenceRadiusM } : {}),
          ...(input.isMain !== undefined ? { isMain: input.isMain } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
        },
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'BRANCH_UPDATED',
        entityType: 'Branch',
        entityId: updated.id,
        metadata: { changes: Object.keys(input) },
      });
      return updated;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (isUniqueConstraintError(error)) throw new HttpError(409, 'BRANCH_CODE_CONFLICT');
    throw error;
  }
}
