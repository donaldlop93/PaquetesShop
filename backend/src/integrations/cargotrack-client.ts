import { XMLParser } from 'fast-xml-parser';
import type { ShipmentStatus } from '@prisma/client';

export interface CargoTrackConfig {
  baseUrl: string;
  apiKey: string;
  agentId?: string;
  allowScrapeFallback?: boolean;
  nodeEnv?: string;
}

export interface CargoTrackQuery {
  className: 'tracking' | 'order' | 'warehouse';
  reference: string;
}

export interface CargoTrackEvent {
  ref: string | null;
  date: string | null;
  code: string;
  description: string | null;
  pod: string | null;
}

export type CargoTrackResult =
  | { ok: true; events: CargoTrackEvent[] }
  | { ok: false; error: 'NOT_CONFIGURED' | 'INVALID_CONFIG' | 'CARGOTRACK_HTTP_ERROR' | 'CARGOTRACK_XML_PARSE_ERROR' };

const ALLOWED_HOST = 'gc.cargotrack.net';
const SCRAPE_URL = 'https://gc.cargotrack.net/m/track.asp';
const TIMEOUT_MS = 8000;

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
  processEntities: false,
});

export function buildCargoTrackUrl(config: CargoTrackConfig, query: CargoTrackQuery): string {
  if (!config.apiKey || !config.apiKey.trim()) throw new Error('CargoTrack API key is required');
  let base: URL;
  try {
    base = new URL(config.baseUrl);
  } catch {
    throw new Error('Invalid CargoTrack base URL');
  }
  if (base.protocol !== 'https:' || base.hostname !== ALLOWED_HOST) {
    throw new Error('CargoTrack base URL must be HTTPS on gc.cargotrack.net');
  }
  if (base.username || base.password) throw new Error('CargoTrack URL must not contain credentials');
  const url = new URL(base.toString());
  url.searchParams.set('api_key', config.apiKey.trim());
  url.searchParams.set('api_action', 'track');
  url.searchParams.set('class', query.className);
  url.searchParams.set('reference', query.reference);
  return url.toString();
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function textValue(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') {
    const text = (value as Record<string, unknown>)['#text'];
    return text === undefined || text === null ? null : String(text).trim() || null;
  }
  const text = String(value).trim();
  return text || null;
}

export function parseCargoTrackXml(xml: string): CargoTrackEvent[] {
  if (typeof xml !== 'string' || !xml.includes('<xml')) {
    throw new Error('CargoTrack XML root is missing');
  }
  const parsed = parser.parse(xml) as Record<string, unknown>;
  const root = (parsed.xml ?? parsed) as Record<string, unknown>;
  const shipments = asArray(root.shipment);
  const events: CargoTrackEvent[] = [];
  for (const shipment of shipments) {
    if (!shipment || typeof shipment !== 'object') continue;
    for (const rawEvent of asArray((shipment as Record<string, unknown>).event)) {
      if (!rawEvent || typeof rawEvent !== 'object') continue;
      const event = rawEvent as Record<string, unknown>;
      const code = textValue(event.code);
      if (!code) continue;
      events.push({
        ref: textValue(event.ref),
        date: textValue(event.date),
        code,
        description: textValue(event.description),
        pod: textValue(event.pod),
      });
    }
  }
  return events;
}

export function mapCargoTrackStatus(code: string): ShipmentStatus | null {
  switch (code.trim()) {
    case '1':
      return 'REGISTRADO';
    case '4':
      return 'EN_BODEGA_MIAMI';
    case '14':
      return 'EN_TRANSITO';
    case '15':
      return 'EN_PAIS_DESTINO';
    case '18':
      return 'ENTREGADO';
    default:
      return null;
  }
}

function parseScrapeHtml(html: string, query: CargoTrackQuery): CargoTrackEvent[] {
  const events: CargoTrackEvent[] = [];
  const statusMatch = html.match(/Estado\s*:\s*([^<]+)/i);
  const text = html.toLowerCase();
  const code = text.includes('entregado en oficina')
    ? '18'
    : text.includes('país de destino') || text.includes('pais de destino')
      ? '15'
      : text.includes('en tránsito') || text.includes('en transito')
        ? '14'
        : text.includes('en bodega miami')
          ? '4'
          : text.includes('pre-alerta')
            ? '1'
            : null;
  if (code) {
    events.push({
      ref: query.reference,
      date: null,
      code,
      description: statusMatch ? statusMatch[1].trim() : null,
      pod: null,
    });
  }
  return events;
}

export async function fetchCargoTrackTracking(
  config: CargoTrackConfig,
  query: CargoTrackQuery,
  fetchImpl: typeof fetch = fetch,
): Promise<CargoTrackResult> {
  if (!config.apiKey || !config.apiKey.trim()) return { ok: false, error: 'NOT_CONFIGURED' };
  let url: string;
  try {
    url = buildCargoTrackUrl(config, query);
  } catch {
    return { ok: false, error: 'INVALID_CONFIG' };
  }

  const attempt = async (): Promise<CargoTrackResult> => {
    let response: Response;
    try {
      response = await fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      return { ok: false, error: 'CARGOTRACK_HTTP_ERROR' };
    }
    if (!response.ok) return { ok: false, error: 'CARGOTRACK_HTTP_ERROR' };
    let body: string;
    try {
      body = await response.text();
      return { ok: true, events: parseCargoTrackXml(body) };
    } catch {
      return { ok: false, error: 'CARGOTRACK_XML_PARSE_ERROR' };
    }
  };

  const result = await attempt();
  if (result.ok) return result;

  const devScrape = config.nodeEnv === 'development' && config.allowScrapeFallback === true;
  if (!devScrape) return result;
  try {
    const response = await fetchImpl(SCRAPE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ track: query.reference, action2: 'process' }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return result;
    const html = await response.text();
    return { ok: true, events: parseScrapeHtml(html, query) };
  } catch {
    return result;
  }
}
