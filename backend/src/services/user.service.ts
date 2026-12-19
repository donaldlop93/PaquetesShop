import { Prisma, type PrismaClient, type UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { HttpError } from '../http/errors.js';
import type { AuthContext } from '../types/express.js';
import { writeAuditLog } from './audit.service.js';

const userInclude = {
  branches: { include: { branch: true }, orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.UserInclude;

type UserWithBranches = Prisma.UserGetPayload<{ include: typeof userInclude }>;

export interface UserCreateInput {
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  password: string;
  branchIds: string[];
}

export interface UserUpdateInput {
  username?: string;
  email?: string;
  fullName?: string;
  role?: UserRole;
  isActive?: boolean;
  branchIds?: string[];
}

export function serializeUser(user: UserWithBranches) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
    branches: user.branches.map(({ branch }) => ({
      id: branch.id,
      code: branch.code,
      name: branch.name,
      active: branch.active,
      isMain: branch.isMain,
    })),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function assertActiveBranches(prisma: PrismaClient, branchIds: string[]): Promise<string[]> {
  const unique = [...new Set(branchIds)];
  const found = await prisma.branch.findMany({
    where: { id: { in: unique }, active: true },
    select: { id: true },
  });
  if (found.length !== unique.length) {
    throw new HttpError(422, 'INVALID_BRANCHES');
  }
  return unique;
}

async function assertAdminInvariant(
  prisma: PrismaClient,
  existing: { id: string; role: UserRole; isActive: boolean },
  nextRole: UserRole,
  nextActive: boolean,
): Promise<void> {
  const wasActiveAdmin = existing.role === 'ADMIN' && existing.isActive;
  const staysActiveAdmin = nextRole === 'ADMIN' && nextActive;
  if (!wasActiveAdmin || staysActiveAdmin) return;
  const otherActiveAdmins = await prisma.user.count({
    where: { role: 'ADMIN', isActive: true, id: { not: existing.id } },
  });
  if (otherActiveAdmins === 0) {
    throw new HttpError(422, 'LAST_ADMIN_REQUIRED');
  }
}

export async function listUsers(prisma: PrismaClient) {
  const users = await prisma.user.findMany({ include: userInclude, orderBy: { fullName: 'asc' } });
  return users.map(serializeUser);
}

export async function createUser(
  prisma: PrismaClient,
  input: UserCreateInput,
  actor: AuthContext,
  ipAddress: string | null,
) {
  const branchIds = await assertActiveBranches(prisma, input.branchIds);
  const passwordHash = await bcrypt.hash(input.password, 10);
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: input.username,
          email: input.email,
          fullName: input.fullName,
          role: input.role,
          passwordHash,
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
        include: userInclude,
      });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'USER_CREATED',
        entityType: 'User',
        entityId: user.id,
        metadata: { username: user.username, role: user.role, branchIds },
        ipAddress,
      });
      return serializeUser(user);
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new HttpError(409, 'USER_CONFLICT');
    throw error;
  }
}

export async function updateUser(
  prisma: PrismaClient,
  id: string,
  input: UserUpdateInput,
  actor: AuthContext,
  ipAddress: string | null,
) {
  const existing = await prisma.user.findUnique({ where: { id }, include: userInclude });
  if (!existing) throw new HttpError(404, 'USER_NOT_FOUND');

  if (input.isActive === false && id === actor.userId) {
    throw new HttpError(422, 'SELF_DEACTIVATION_FORBIDDEN');
  }

  const nextRole = input.role ?? existing.role;
  const nextActive = input.isActive ?? existing.isActive;
  await assertAdminInvariant(prisma, existing, nextRole, nextActive);

  const branchIds = input.branchIds ? await assertActiveBranches(prisma, input.branchIds) : undefined;

  try {
    return await prisma.$transaction(async (tx) => {
      if (branchIds) {
        await tx.userBranch.deleteMany({ where: { userId: id } });
        await tx.userBranch.createMany({
          data: branchIds.map((branchId) => ({ userId: id, branchId })),
          skipDuplicates: true,
        });
      }
      await tx.user.update({
        where: { id },
        data: {
          ...(input.username !== undefined ? { username: input.username } : {}),
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.role !== undefined ? { role: input.role } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      const updated = await tx.user.findUniqueOrThrow({ where: { id }, include: userInclude });
      await writeAuditLog(tx, {
        userId: actor.userId,
        action: 'USER_UPDATED',
        entityType: 'User',
        entityId: id,
        metadata: {
          changes: Object.keys(input),
          ...(input.branchIds ? { branchIds } : {}),
        },
        ipAddress,
      });
      return serializeUser(updated);
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) throw new HttpError(409, 'USER_CONFLICT');
    throw error;
  }
}

export async function resetUserPassword(
  prisma: PrismaClient,
  id: string,
  password: string,
  actor: AuthContext,
  ipAddress: string | null,
) {
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new HttpError(404, 'USER_NOT_FOUND');
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { passwordHash } });
    await writeAuditLog(tx, {
      userId: actor.userId,
      action: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: id,
      ipAddress,
    });
  });
}
