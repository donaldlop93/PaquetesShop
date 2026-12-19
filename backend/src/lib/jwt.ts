import jwt, { type JwtPayload, type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '@prisma/client';
import { HttpError } from '../http/errors.js';

export const JWT_ISSUER = 'paquetes-jinotega';
export const JWT_AUDIENCE = 'paquetes-erp';

const ROLES: readonly UserRole[] = ['ADMIN', 'CONTADOR', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR'];

export interface AuthTokenClaims {
  userId: string;
  role: UserRole;
  branchId: string;
  employeeId: string | null;
  tokenVersion?: number;
}

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function signAccessToken(
  payload: AuthTokenClaims,
  secret: string,
  expiresIn: string | number = '8h',
): string {
  return jwt.sign(
    {
      role: payload.role,
      branchId: payload.branchId,
      employeeId: payload.employeeId,
      tokenVersion: payload.tokenVersion ?? 0,
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: expiresIn as SignOptions['expiresIn'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      subject: payload.userId,
    },
  );
}

export function verifyAccessToken(token: string, secret: string): AuthTokenClaims {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
  } catch {
    throw new HttpError(401, 'UNAUTHENTICATED');
  }

  if (
    typeof decoded === 'string' ||
    typeof decoded.sub !== 'string' ||
    !isUserRole(decoded.role) ||
    typeof decoded.branchId !== 'string'
  ) {
    throw new HttpError(401, 'UNAUTHENTICATED');
  }

  return {
    userId: decoded.sub,
    role: decoded.role,
    branchId: decoded.branchId,
    employeeId: typeof decoded.employeeId === 'string' ? decoded.employeeId : null,
    tokenVersion: typeof decoded.tokenVersion === 'number' ? decoded.tokenVersion : 0,
  };
}
