import { Router, type Request } from 'express';
import type { Branch, User, UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { signAccessToken } from '../lib/jwt.js';
import { requireAuth } from '../middleware/auth.js';
import { createLoginLimiter } from '../middleware/rateLimit.js';
import { writeAuditLog } from '../services/audit.service.js';

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(160),
  password: z.string().min(1).max(200),
  branchId: z.string().min(1).optional(),
});

type UserWithBranches = User & {
  branches: Array<{ branch: Branch }>;
  employee: { id: string } | null;
};

function publicUser(user: UserWithBranches) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    employeeId: user.employee?.id ?? null,
  };
}

function publicBranch(branch: Branch) {
  return {
    id: branch.id,
    code: branch.code,
    name: branch.name,
    active: branch.active,
    isMain: branch.isMain,
  };
}

function sortBranches(branches: Branch[]): Branch[] {
  return [...branches].sort((a, b) => {
    if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
    return a.code.localeCompare(b.code);
  });
}

function clientIp(req: Request): string | null {
  return req.ip ?? null;
}

function findUser(prisma: AppLocals['prisma'], identifier: string): Promise<UserWithBranches | null> {
  const trimmed = identifier.trim();
  const normalizedEmail = trimmed.toLowerCase();
  return prisma.user.findFirst({
    where: {
      OR: [{ email: normalizedEmail }, { username: trimmed }],
    },
    include: {
      branches: { include: { branch: true } },
      employee: { select: { id: true } },
    },
  }) as Promise<UserWithBranches | null>;
}

async function allowedBranchesFor(prisma: AppLocals['prisma'], user: UserWithBranches): Promise<Branch[]> {
  if (user.role === 'ADMIN') {
    const branches = await prisma.branch.findMany({ where: { active: true } });
    return sortBranches(branches);
  }
  return sortBranches(user.branches.map((membership) => membership.branch).filter((branch) => branch.active));
}

export function createAuthRouter(deps: AppLocals): Router {
  const router = Router();
  const loginLimiter = createLoginLimiter();

  router.post(
    '/login',
    loginLimiter,
    asyncHandler(async (req, res) => {
      if (!deps.jwtSecret) throw new HttpError(500, 'AUTH_NOT_CONFIGURED');

      const body = parseBody(loginSchema, req.body);
      const user = await findUser(deps.prisma, body.identifier);
      const passwordOk = await bcrypt.compare(
        body.password,
        user?.passwordHash ?? '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy',
      );
      if (!user || !user.isActive || !passwordOk) {
        throw new HttpError(401, 'CREDENTIALS_INVALID');
      }

      const allowed = await allowedBranchesFor(deps.prisma, user);
      let selected: Branch | undefined;
      if (body.branchId) {
        selected = allowed.find((branch) => branch.id === body.branchId);
        if (!selected) throw new HttpError(403, 'BRANCH_FORBIDDEN');
      } else {
        selected = allowed.find((branch) => branch.isMain) ?? allowed[0];
      }
      if (!selected) throw new HttpError(403, 'NO_ACTIVE_BRANCH');

      const token = signAccessToken(
        {
          userId: user.id,
          role: user.role as UserRole,
          branchId: selected.id,
          employeeId: user.employee?.id ?? null,
          tokenVersion: user.tokenVersion,
        },
        deps.jwtSecret,
        deps.jwtExpiresIn,
      );

      await deps.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await writeAuditLog(tx, {
          userId: user.id,
          action: 'AUTH_LOGIN',
          entityType: 'User',
          entityId: user.id,
          metadata: { branchId: selected.id, role: user.role },
          ipAddress: clientIp(req),
        });
      });

      res.status(200).json({
        token,
        expiresIn: deps.jwtExpiresIn,
        user: publicUser(user),
        branches: allowed.map(publicBranch),
      });
    }),
  );

  router.get(
    '/me',
    requireAuth(deps.prisma, deps.jwtSecret ?? ''),
    asyncHandler(async (req, res) => {
      const auth = req.auth;
      if (!auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const [user, branches] = await Promise.all([
        deps.prisma.user.findUniqueOrThrow({
          where: { id: auth.userId },
          include: { employee: { select: { id: true } }, branches: { include: { branch: true } } },
        }),
        deps.prisma.branch.findMany({
          where: { id: { in: auth.branchIds } },
        }),
      ]);
      res.status(200).json({
        user: publicUser(user as UserWithBranches),
        branches: sortBranches(branches).map(publicBranch),
        activeBranchId: auth.branchId,
      });
    }),
  );

  return router;
}
