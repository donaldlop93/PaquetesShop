import { rateLimit } from 'express-rate-limit';

const limiterOptions = {
  standardHeaders: true as const,
  legacyHeaders: false as const,
  handler: (
    _req: unknown,
    res: { status: (code: number) => { json: (body: unknown) => unknown } },
  ) => res.status(429).json({ error: 'TOO_MANY_REQUESTS' }),
};

export function createGlobalLimiter() {
  return rateLimit({
    ...limiterOptions,
    windowMs: 15 * 60 * 1000,
    limit: 1000,
  });
}

export function createLoginLimiter() {
  return rateLimit({
    ...limiterOptions,
    windowMs: 15 * 60 * 1000,
    limit: 10,
  });
}

export function createLockerLimiter() {
  return rateLimit({
    ...limiterOptions,
    windowMs: 60 * 1000,
    limit: 10,
  });
}

export function createPublicLimiter() {
  return rateLimit({
    ...limiterOptions,
    windowMs: 60 * 1000,
    limit: 30,
  });
}
