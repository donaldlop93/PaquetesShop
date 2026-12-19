import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createUser,
  listUsers,
  resetUserPassword,
  updateUser,
} from '../services/user.service.js';

const roleSchema = z.enum(['ADMIN', 'CONTADOR', 'CAJERO', 'OPERADOR_BODEGA', 'REPARTIDOR']);
const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[a-zA-Z0-9._-]+$/);
const emailSchema = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
const passwordSchema = z.string().min(12).max(200);
const branchIdsSchema = z.array(z.string().min(1)).min(1);

const createSchema = z.object({
  username: usernameSchema,
  email: emailSchema,
  fullName: z.string().trim().min(1).max(160),
  role: roleSchema,
  password: passwordSchema,
  branchIds: branchIdsSchema,
});

const updateSchema = z.object({
  username: usernameSchema.optional(),
  email: emailSchema.optional(),
  fullName: z.string().trim().min(1).max(160).optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
  branchIds: branchIdsSchema.optional(),
});

const resetPasswordSchema = z.object({ password: passwordSchema });

export function createUserRouter(deps: AppLocals): Router {
  const router = Router();
  const secret = deps.jwtSecret;
  if (!secret) {
    throw new Error('JWT secret is required for user routes');
  }
  router.use(requireAuth(deps.prisma, secret), requireRole('ADMIN'));

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const users = await listUsers(deps.prisma);
      res.status(200).json({ users });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      const user = await createUser(deps.prisma, input, req.auth, req.ip ?? null);
      res.status(201).json({ user });
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(updateSchema, req.body);
      const user = await updateUser(deps.prisma, req.params.id, input, req.auth, req.ip ?? null);
      res.status(200).json({ user });
    }),
  );

  router.post(
    '/:id/reset-password',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const { password } = parseBody(resetPasswordSchema, req.body);
      await resetUserPassword(deps.prisma, req.params.id, password, req.auth, req.ip ?? null);
      res.status(200).json({ ok: true });
    }),
  );

  return router;
}
