import type { PrismaClient, UserRole } from '@prisma/client';
import type { RequestHandler } from 'express';
import { HttpError } from '../http/errors.js';
import { verifyAccessToken } from '../lib/jwt.js';
import type { AuthContext } from '../types/express.js';

export function requireAuth(prisma: PrismaClient, secret: string): RequestHandler {
  return async (req, _res, next) => {
    try {
      const header = req.header('authorization');
      if (!header || !header.startsWith('Bearer ')) {
        throw new HttpError(401, 'UNAUTHENTICATED');
      }
      const token = header.slice('Bearer '.length).trim();
      if (!token) {
        throw new HttpError(401, 'UNAUTHENTICATED');
      }

      const claims = verifyAccessToken(token, secret);
      const user = await prisma.user.findUnique({
        where: { id: claims.userId },
        include: {
          branches: { include: { branch: { select: { id: true, active: true } } } },
          employee: { select: { id: true } },
        },
      });
      if (!user || !user.isActive || (claims.tokenVersion ?? 0) !== user.tokenVersion) {
        throw new HttpError(401, 'UNAUTHENTICATED');
      }

      let branchIds: string[];
      if (user.role === 'ADMIN') {
        const activeBranches = await prisma.branch.findMany({
          where: { active: true },
          select: { id: true },
        });
        branchIds = activeBranches.map((branch) => branch.id);
      } else {
        branchIds = user.branches
          .filter((membership) => membership.branch.active)
          .map((membership) => membership.branchId);
      }

      if (!branchIds.includes(claims.branchId)) {
        throw new HttpError(401, 'UNAUTHENTICATED');
      }

      const auth: AuthContext = {
        userId: user.id,
        role: user.role,
        branchId: claims.branchId,
        employeeId: user.employee?.id ?? null,
        branchIds,
      };
      req.auth = auth;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new HttpError(401, 'UNAUTHENTICATED'));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new HttpError(403, 'FORBIDDEN'));
      return;
    }
    next();
  };
}

export function assertBranchAccess(auth: AuthContext, branchId: string): void {
  if (auth.role === 'ADMIN') return;
  if (!auth.branchIds.includes(branchId)) {
    throw new HttpError(403, 'BRANCH_FORBIDDEN');
  }
}
