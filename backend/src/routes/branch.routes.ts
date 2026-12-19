import { Router } from 'express';
import { z } from 'zod';
import type { AppLocals } from '../app.js';
import { HttpError, asyncHandler } from '../http/errors.js';
import { parseBody } from '../http/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createBranch,
  getBranch,
  listBranches,
  serializeBranch,
  updateBranch,
} from '../services/branch.service.js';

const codeField = z
  .string()
  .transform((value) => value.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{2,20}$/));

const createSchema = z.object({
  code: codeField,
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(1).max(40),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  geofenceRadiusM: z.number().int().min(10).max(5000).default(120),
  isMain: z.boolean().default(false),
});

const updateSchema = z
  .object({
    code: codeField.optional(),
    name: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().min(1).max(200).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    geofenceRadiusM: z.number().int().min(10).max(5000).optional(),
    isMain: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

export function createBranchRouter(deps: AppLocals): Router {
  const router = Router();
  router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const branches = await listBranches(deps.prisma, req.auth);
      res.status(200).json({ branches: branches.map(serializeBranch) });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const branch = await getBranch(deps.prisma, req.auth, req.params.id);
      res.status(200).json({ branch: serializeBranch(branch) });
    }),
  );

  router.post(
    '/',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(createSchema, req.body);
      const branch = await createBranch(deps.prisma, input, req.auth);
      res.status(201).json({ branch: serializeBranch(branch) });
    }),
  );

  router.patch(
    '/:id',
    requireRole('ADMIN'),
    asyncHandler(async (req, res) => {
      if (!req.auth) throw new HttpError(401, 'UNAUTHENTICATED');
      const input = parseBody(updateSchema, req.body);
      const branch = await updateBranch(deps.prisma, req.params.id, input, req.auth);
      res.status(200).json({ branch: serializeBranch(branch) });
    }),
  );

  return router;
}
