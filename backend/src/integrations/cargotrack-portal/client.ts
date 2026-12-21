import {
  CargoTrackPortalConfigError,
  loadCargoTrackPortalConfig,
  normalizePortalBaseUrl,
  type CargoTrackPortalConfig,
} from './config.js';
import type { PortalLogger } from './logger.js';
import { parseWarehouseDetailHtml, parseWarehouseListHtml } from './parser.js';
import type {
  CargoTrackPortalError,
  CargoTrackPortalErrorCode,
  CargoTrackPortalResult,
  SearchWarehouseParams,
  WarehouseDetail,
  WarehouseRow,
} from './types.js';

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const SEARCH_PATH = '/appl2.0/agent/whs.asp';
const DETAIL_PATH = '/appl2.0/agent/whs_detail.asp';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export interface CargoTrackPortalClientDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  logger?: PortalLogger;
}

export interface CargoTrackPortalClient {
  searchWarehouse(params?: SearchWarehouseParams): Promise<CargoTrackPortalResult<WarehouseRow[]>>;
  getWarehouseDetail(id: string | number): Promise<CargoTrackPortalResult<WarehouseDetail>>;
}

function failure(
  error: CargoTrackPortalErrorCode,
  status?: number,
): CargoTrackPortalError {
  return status === undefined ? { ok: false, error } : { ok: false, error, status };
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError');
}

function validatePortalEndpoint(config: CargoTrackPortalConfig): string {
  const normalized = normalizePortalBaseUrl(config.baseUrl);
  if (normalized !== config.baseUrl.replace(/\/+$/, '')) {
    throw new CargoTrackPortalConfigError('invalid normalized base URL');
  }
  return normalized;
}

export function createCargoTrackPortalClient(
  config: CargoTrackPortalConfig,
  deps: CargoTrackPortalClientDeps = {},
): CargoTrackPortalClient {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => Date.now());
  const logger = deps.logger;

  let queue: Promise<void> = Promise.resolve();
  let lastRequestStartedAt: number | null = null;

  const waitForSlot = async (): Promise<void> => {
    if (lastRequestStartedAt !== null) {
      const elapsed = now() - lastRequestStartedAt;
      const remaining = config.minIntervalMs - elapsed;
      if (remaining > 0) await sleep(remaining);
    }
    lastRequestStartedAt = now();
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const execute = async <T>(
    operation: string,
    url: URL,
    init: RequestInit,
    parse: (html: string) => T,
  ): Promise<CargoTrackPortalResult<T>> => {
    if (!config.enabled) return failure('CARGOTRACK_PORTAL_DISABLED');
    if (!config.cookie.trim()) return failure('CARGOTRACK_PORTAL_NOT_CONFIGURED');
    try {
      validatePortalEndpoint(config);
    } catch {
      return failure('CARGOTRACK_PORTAL_INVALID_CONFIG');
    }

    return enqueue(async () => {
      const maxAttempts = Math.max(1, config.maxAttempts);
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        await waitForSlot();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(1, config.timeoutMs));
        const startedAt = now();
        try {
          const response = await fetchImpl(url.toString(), {
            ...init,
            redirect: 'manual',
            signal: controller.signal,
          });
          const durationMs = now() - startedAt;

          if (response.status === 401 || response.status === 403) {
            logger?.warn('CargoTrack portal session expired', {
              operation,
              attempt,
              status: response.status,
              durationMs,
            });
            return failure('CARGOTRACK_PORTAL_SESSION_EXPIRED', response.status);
          }

          if (REDIRECT_STATUSES.has(response.status)) {
            logger?.warn('CargoTrack portal unexpected redirect', {
              operation,
              attempt,
              status: response.status,
              durationMs,
            });
            return failure('CARGOTRACK_PORTAL_HTTP_ERROR', response.status);
          }

          if (response.ok) {
            const html = await response.text();
            try {
              const data = parse(html);
              logger?.info('CargoTrack portal request completed', {
                operation,
                attempt,
                status: response.status,
                durationMs: now() - startedAt,
              });
              return { ok: true, data };
            } catch {
              logger?.warn('CargoTrack portal HTML parse failed', {
                operation,
                attempt,
                status: response.status,
                durationMs: now() - startedAt,
              });
              return failure('CARGOTRACK_PORTAL_PARSE_ERROR');
            }
          }

          if (RETRYABLE_STATUSES.has(response.status)) {
            if (attempt < maxAttempts) {
              const delay = Math.max(0, config.retryBaseDelayMs) * 2 ** (attempt - 1);
              logger?.warn('CargoTrack portal transient error; retrying', {
                operation,
                attempt,
                status: response.status,
                durationMs,
                retryDelayMs: delay,
              });
              await sleep(delay);
              continue;
            }
            logger?.warn('CargoTrack portal retries exhausted', {
              operation,
              attempt,
              status: response.status,
              durationMs,
            });
            return failure(
              response.status === 429 ? 'CARGOTRACK_PORTAL_RATE_LIMITED' : 'CARGOTRACK_PORTAL_HTTP_ERROR',
              response.status,
            );
          }

          logger?.warn('CargoTrack portal HTTP error', {
            operation,
            attempt,
            status: response.status,
            durationMs,
          });
          return failure('CARGOTRACK_PORTAL_HTTP_ERROR', response.status);
        } catch (error) {
          const aborted = isAbortError(error, controller.signal);
          const code: CargoTrackPortalErrorCode = aborted
            ? 'CARGOTRACK_PORTAL_TIMEOUT'
            : 'CARGOTRACK_PORTAL_NETWORK_ERROR';
          logger?.warn('CargoTrack portal request failed', {
            operation,
            attempt,
            error: code,
            durationMs: now() - startedAt,
          });
          return failure(code);
        } finally {
          clearTimeout(timer);
        }
      }
      return failure('CARGOTRACK_PORTAL_HTTP_ERROR');
    });
  };

  return {
    async searchWarehouse(params: SearchWarehouseParams = {}) {
      if (!config.enabled) return failure('CARGOTRACK_PORTAL_DISABLED');
      if (!config.cookie.trim()) return failure('CARGOTRACK_PORTAL_NOT_CONFIGURED');
      if (params.offset !== undefined && (!Number.isInteger(params.offset) || params.offset < 0)) {
        return failure('CARGOTRACK_PORTAL_INVALID_INPUT');
      }
      const base = validatePortalEndpointSafe(config);
      if (!base) return failure('CARGOTRACK_PORTAL_INVALID_CONFIG');
      const url = new URL(`${base}${SEARCH_PATH}`);
      if (params.offset !== undefined) url.searchParams.set('offset', String(params.offset));
      const body = new URLSearchParams({
        warehouse_id: params.warehouseId ?? '',
        tracking_number: params.trackingNumber ?? '',
        shipper: params.shipper ?? '',
        reference: params.reference ?? '',
        consignee: params.consignee ?? '',
        total_pieces: '',
        onhand: '',
      });
      return execute(
        'searchWarehouse',
        url,
        {
          method: 'POST',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'Content-Type': 'application/x-www-form-urlencoded',
            Cookie: config.cookie,
            'User-Agent': 'PaquetesJinotegaERP-CargoTrackPortalFallback/1.0',
          },
          body: body.toString(),
        },
        parseWarehouseListHtml,
      );
    },

    async getWarehouseDetail(id: string | number) {
      if (!config.enabled) return failure('CARGOTRACK_PORTAL_DISABLED');
      if (!config.cookie.trim()) return failure('CARGOTRACK_PORTAL_NOT_CONFIGURED');
      const value = String(id ?? '').trim();
      if (!value) return failure('CARGOTRACK_PORTAL_INVALID_INPUT');
      const base = validatePortalEndpointSafe(config);
      if (!base) return failure('CARGOTRACK_PORTAL_INVALID_CONFIG');
      const url = new URL(`${base}${DETAIL_PATH}`);
      url.searchParams.set('id', value);
      return execute(
        'getWarehouseDetail',
        url,
        {
          method: 'GET',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            Cookie: config.cookie,
            'User-Agent': 'PaquetesJinotegaERP-CargoTrackPortalFallback/1.0',
          },
        },
        parseWarehouseDetailHtml,
      );
    },
  };
}

function validatePortalEndpointSafe(config: CargoTrackPortalConfig): string | null {
  try {
    return validatePortalEndpoint(config);
  } catch {
    return null;
  }
}

export interface PortalTopLevelOptions {
  config?: CargoTrackPortalConfig;
  deps?: CargoTrackPortalClientDeps;
}

interface CachedPortalClient {
  config: CargoTrackPortalConfig;
  deps: CargoTrackPortalClientDeps | undefined;
  client: CargoTrackPortalClient;
}

const topLevelClients: CachedPortalClient[] = [];

function sameConfig(a: CargoTrackPortalConfig, b: CargoTrackPortalConfig): boolean {
  return (
    a.enabled === b.enabled &&
    a.baseUrl === b.baseUrl &&
    a.cookie === b.cookie &&
    a.timeoutMs === b.timeoutMs &&
    a.minIntervalMs === b.minIntervalMs &&
    a.maxAttempts === b.maxAttempts &&
    a.retryBaseDelayMs === b.retryBaseDelayMs
  );
}

function sameDeps(a: CargoTrackPortalClientDeps | undefined, b: CargoTrackPortalClientDeps | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.fetchImpl === b.fetchImpl && a.sleep === b.sleep && a.now === b.now && a.logger === b.logger;
}

function clientFromOptions(options: PortalTopLevelOptions): CargoTrackPortalClient | CargoTrackPortalError {
  try {
    const config = options.config ?? loadCargoTrackPortalConfig();
    const existing = topLevelClients.find(
      (entry) => sameConfig(entry.config, config) && sameDeps(entry.deps, options.deps),
    );
    if (existing) return existing.client;
    const client = createCargoTrackPortalClient(config, options.deps);
    topLevelClients.push({ config, deps: options.deps, client });
    if (topLevelClients.length > 8) topLevelClients.shift();
    return client;
  } catch {
    return failure('CARGOTRACK_PORTAL_INVALID_CONFIG');
  }
}

export async function searchWarehouse(
  params: SearchWarehouseParams = {},
  options: PortalTopLevelOptions = {},
): Promise<CargoTrackPortalResult<WarehouseRow[]>> {
  const client = clientFromOptions(options);
  if ('ok' in client) return client;
  return client.searchWarehouse(params);
}

export async function getWarehouseDetail(
  id: string | number,
  options: PortalTopLevelOptions = {},
): Promise<CargoTrackPortalResult<WarehouseDetail>> {
  const client = clientFromOptions(options);
  if ('ok' in client) return client;
  return client.getWarehouseDetail(id);
}
