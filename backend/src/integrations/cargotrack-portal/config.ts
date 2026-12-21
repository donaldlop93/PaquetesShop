import { z } from 'zod';

const ALLOWED_PORTAL_HOST = 'gc.cargotrack.net';
export const DEFAULT_PORTAL_BASE_URL = 'https://gc.cargotrack.net';
export const DEFAULT_PORTAL_TIMEOUT_MS = 15_000;
export const DEFAULT_PORTAL_MIN_INTERVAL_MS = 1_500;
export const DEFAULT_PORTAL_MAX_ATTEMPTS = 3;
export const DEFAULT_PORTAL_RETRY_BASE_DELAY_MS = 1_000;

export class CargoTrackPortalConfigError extends Error {
  readonly code = 'CARGOTRACK_PORTAL_INVALID_CONFIG';

  constructor(message: string) {
    super(`CARGOTRACK_PORTAL_INVALID_CONFIG: ${message}`);
    this.name = 'CargoTrackPortalConfigError';
  }
}

export interface CargoTrackPortalConfig {
  enabled: boolean;
  baseUrl: string;
  cookie: string;
  timeoutMs: number;
  minIntervalMs: number;
  maxAttempts: number;
  retryBaseDelayMs: number;
}

const portalEnvSchema = z.object({
  CARGOTRACK_PORTAL_FALLBACK_ENABLED: z.string().optional(),
  CARGOTRACK_PORTAL_BASE_URL: z.string().optional(),
  CARGOTRACK_PORTAL_COOKIE: z.string().optional(),
});

export function normalizePortalBaseUrl(raw: string | undefined): string {
  const value = (raw ?? DEFAULT_PORTAL_BASE_URL).trim();
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new CargoTrackPortalConfigError('CARGOTRACK_PORTAL_BASE_URL must be a valid URL');
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname.toLowerCase() !== ALLOWED_PORTAL_HOST ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new CargoTrackPortalConfigError(`CARGOTRACK_PORTAL_BASE_URL must use https://${ALLOWED_PORTAL_HOST}`);
  }
  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname === '/' ? '' : pathname}`;
}

export function loadCargoTrackPortalConfig(env: NodeJS.ProcessEnv = process.env): CargoTrackPortalConfig {
  const raw = portalEnvSchema.parse({
    CARGOTRACK_PORTAL_FALLBACK_ENABLED: env.CARGOTRACK_PORTAL_FALLBACK_ENABLED,
    CARGOTRACK_PORTAL_BASE_URL: env.CARGOTRACK_PORTAL_BASE_URL,
    CARGOTRACK_PORTAL_COOKIE: env.CARGOTRACK_PORTAL_COOKIE,
  });
  const enabled = (raw.CARGOTRACK_PORTAL_FALLBACK_ENABLED ?? 'false').trim().toLowerCase() === 'true';
  const baseUrl = enabled
    ? normalizePortalBaseUrl(raw.CARGOTRACK_PORTAL_BASE_URL)
    : (raw.CARGOTRACK_PORTAL_BASE_URL ?? DEFAULT_PORTAL_BASE_URL).trim() || DEFAULT_PORTAL_BASE_URL;
  return {
    enabled,
    baseUrl,
    cookie: (raw.CARGOTRACK_PORTAL_COOKIE ?? '').trim(),
    timeoutMs: DEFAULT_PORTAL_TIMEOUT_MS,
    minIntervalMs: DEFAULT_PORTAL_MIN_INTERVAL_MS,
    maxAttempts: DEFAULT_PORTAL_MAX_ATTEMPTS,
    retryBaseDelayMs: DEFAULT_PORTAL_RETRY_BASE_DELAY_MS,
  };
}
