import express from 'express';
import type { PrismaClient } from '@prisma/client';
import { getPrisma } from './db/prisma.js';

export interface AppOptions {
  prisma?: PrismaClient;
  jwtSecret?: string;
  jwtExpiresIn?: string;
}

export interface AppLocals {
  prisma: PrismaClient;
  jwtSecret?: string;
  jwtExpiresIn: string;
}

export function createApp(options: AppOptions = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const locals: AppLocals = {
    prisma: options.prisma ?? getPrisma(),
    jwtSecret: options.jwtSecret,
    jwtExpiresIn: options.jwtExpiresIn ?? '8h',
  };
  app.locals.appDeps = locals;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  return app;
}
