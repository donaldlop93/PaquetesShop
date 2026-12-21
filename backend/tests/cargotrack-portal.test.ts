import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createCargoTrackPortalClient,
  getWarehouseDetail,
  loadCargoTrackPortalConfig,
  searchWarehouse,
  parseWarehouseDetailHtml,
  parseWarehouseListHtml,
  type CargoTrackPortalConfig,
} from '../src/integrations/cargotrack-portal/index.js';
import { CargoTrackPortalParseError } from '../src/integrations/cargotrack-portal/parser.js';
import { createPortalLogger, redactSensitiveText, sanitizeLogMetadata } from '../src/integrations/cargotrack-portal/logger.js';

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, 'fixtures', 'cargotrack-portal', name), 'utf8');
const listHtml = fixture('warehouse-list.html');
const detailHtml = fixture('warehouse-detail.html');
const realStructureDetailHtml = fixture('warehouse-detail-real-structure.html');
const malformedHtml = fixture('malformed.html');

const baseConfig = (overrides: Partial<CargoTrackPortalConfig> = {}): CargoTrackPortalConfig => ({
  enabled: true,
  baseUrl: 'https://gc.cargotrack.net',
  cookie: 'SYNTH_COOKIE=synthetic-value',
  timeoutMs: 15_000,
  minIntervalMs: 0,
  maxAttempts: 3,
  retryBaseDelayMs: 10,
  ...overrides,
});

const noSleep = vi.fn(async () => undefined);

describe('CargoTrack portal config', () => {
  it('defaults disabled with empty cookie and validates allowed base host', () => {
    const config = loadCargoTrackPortalConfig({});
    expect(config.enabled).toBe(false);
    expect(config.baseUrl).toBe('https://gc.cargotrack.net');
    expect(config.cookie).toBe('');

    const enabled = loadCargoTrackPortalConfig({
      CARGOTRACK_PORTAL_FALLBACK_ENABLED: 'true',
      CARGOTRACK_PORTAL_BASE_URL: 'https://gc.cargotrack.net',
      CARGOTRACK_PORTAL_COOKIE: 'SYNTH_COOKIE=synthetic-value',
    });
    expect(enabled.enabled).toBe(true);
    expect(enabled.cookie).toBe('SYNTH_COOKIE=synthetic-value');

    expect(() =>
      loadCargoTrackPortalConfig({
        CARGOTRACK_PORTAL_FALLBACK_ENABLED: 'true',
        CARGOTRACK_PORTAL_BASE_URL: 'http://gc.cargotrack.net',
      }),
    ).toThrow(/CARGOTRACK_PORTAL_INVALID_CONFIG/);
    expect(() =>
      loadCargoTrackPortalConfig({
        CARGOTRACK_PORTAL_FALLBACK_ENABLED: 'true',
        CARGOTRACK_PORTAL_BASE_URL: 'https://evil.example',
      }),
    ).toThrow(/CARGOTRACK_PORTAL_INVALID_CONFIG/);

    const disabled = loadCargoTrackPortalConfig({ CARGOTRACK_PORTAL_BASE_URL: 'http://invalid.example' });
    expect(disabled.enabled).toBe(false);
    expect(disabled.baseUrl).toBe('http://invalid.example');
  });

  it('top-level disabled call with invalid URL returns DISABLED without network', async () => {
    const fakeFetch = vi.fn() as unknown as typeof fetch;
    const config = baseConfig({ enabled: false, baseUrl: 'http://invalid.example', cookie: '' });
    const result = await searchWarehouse(
      { trackingNumber: 'SYNTH-TRK-0001' },
      { config, deps: { fetchImpl: fakeFetch, sleep: noSleep } },
    );
    expect(result).toEqual({ ok: false, error: 'CARGOTRACK_PORTAL_DISABLED' });
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});

describe('CargoTrack portal parser', () => {
  it('parses warehouse list rows from the expected table headers', () => {
    expect(parseWarehouseListHtml(listHtml)).toEqual([
      {
        warehouseId: '900001',
        date: '12/18/2026',
        consignee: 'Synthetic Consignee One',
        pieces: 1,
        weightLb: 8.3,
        chargeableWeightLb: 8.5,
        volume: 0.75,
        value: 125.5,
      },
      {
        warehouseId: '900002',
        date: '12/19/2026',
        consignee: 'Synthetic Consignee Two',
        pieces: 3,
        weightLb: 1200.25,
        chargeableWeightLb: 1205,
        volume: null,
        value: 2400,
      },
    ]);
  });

  it('parses detail labels, events and raw status', () => {
    expect(parseWarehouseDetailHtml(detailHtml)).toEqual({
      trackingNumber: 'SYNTH-TRK-0001',
      consignee: 'Synthetic Consignee One',
      reference: 'SYNTH-REF-01',
      pieces: 2,
      weightLb: 8.3,
      dimensions: '10 x 8 x 6 in',
      events: [
        { date: '12/18/2026', time: '16:27', location: 'MIA', description: 'MIA Received' },
        { date: '12/19/2026', time: '09:05', location: 'MIA', description: 'Synthetic warehouse movement' },
      ],
      status: 'Available',
    });
  });

  it('parses the portal input/table detail layout with headerless tracking events', () => {
    expect(parseWarehouseDetailHtml(realStructureDetailHtml)).toEqual({
      trackingNumber: 'SYNTH-TRK-0001',
      consignee: 'Synthetic Consignee One',
      reference: 'SYNTH-REF-01',
      pieces: 1,
      weightLb: 8.25,
      dimensions: '10x8x6',
      events: [
        { date: '12/18/2026', time: '16:27', location: 'MIA', description: 'Received' },
        { date: '12/19/2026', time: '09:05', location: 'MIA', description: 'Synthetic warehouse movement' },
      ],
      status: 'On Hand',
    });
  });

  it('throws PARSE_ERROR when expected structure is missing', () => {
    expect(() => parseWarehouseListHtml(malformedHtml)).toThrow(CargoTrackPortalParseError);
    expect(() => parseWarehouseDetailHtml(malformedHtml)).toThrow(/CARGOTRACK_PORTAL_PARSE_ERROR/);
    expect(() => parseWarehouseListHtml('<table><tr><th>Warehouse ID</th></tr></table>')).toThrow(
      /CARGOTRACK_PORTAL_PARSE_ERROR/,
    );
  });
});

describe('CargoTrack portal client', () => {
  it('flag off returns DISABLED without network', async () => {
    const fakeFetch = vi.fn() as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig({ enabled: false }), { fetchImpl: fakeFetch, sleep: noSleep });
    expect(await client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' })).toEqual({
      ok: false,
      error: 'CARGOTRACK_PORTAL_DISABLED',
    });
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it('missing cookie returns NOT_CONFIGURED without network', async () => {
    const fakeFetch = vi.fn() as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig({ cookie: '   ' }), { fetchImpl: fakeFetch, sleep: noSleep });
    expect(await client.getWarehouseDetail('900001')).toEqual({
      ok: false,
      error: 'CARGOTRACK_PORTAL_NOT_CONFIGURED',
    });
    expect(fakeFetch).not.toHaveBeenCalled();
  });

  it('searchWarehouse posts documented form fields and parses the list', async () => {
    const fakeFetch = vi.fn(async () => new Response(listHtml, { status: 200 })) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig(), { fetchImpl: fakeFetch, sleep: noSleep });
    const result = await client.searchWarehouse({
      trackingNumber: 'SYNTH-TRK-0001',
      warehouseId: '900001',
      reference: 'SYNTH-REF-01',
      shipper: 'SYNTH SHIPPER',
      consignee: 'Synthetic Consignee One',
      offset: 15,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toHaveLength(2);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const call = (fakeFetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    const url = new URL(String(call[0]));
    expect(url.origin).toBe('https://gc.cargotrack.net');
    expect(url.pathname).toBe('/appl2.0/agent/whs.asp');
    expect(url.searchParams.get('offset')).toBe('15');
    const init = call[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    const headers = new Headers(init.headers);
    expect(headers.get('cookie')).toBe('SYNTH_COOKIE=synthetic-value');
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('warehouse_id')).toBe('900001');
    expect(form.get('tracking_number')).toBe('SYNTH-TRK-0001');
    expect(form.get('shipper')).toBe('SYNTH SHIPPER');
    expect(form.get('reference')).toBe('SYNTH-REF-01');
    expect(form.get('consignee')).toBe('Synthetic Consignee One');
    expect(form.get('total_pieces')).toBe('');
    expect(form.get('onhand')).toBe('');
  });

  it('getWarehouseDetail gets whs_detail.asp with encoded id and parses detail', async () => {
    const fakeFetch = vi.fn(async () => new Response(detailHtml, { status: 200 })) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig(), { fetchImpl: fakeFetch, sleep: noSleep });
    const result = await client.getWarehouseDetail('900001');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.trackingNumber).toBe('SYNTH-TRK-0001');
      expect(result.data.events).toHaveLength(2);
    }
    const call = (fakeFetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[0];
    const url = new URL(String(call[0]));
    expect(url.pathname).toBe('/appl2.0/agent/whs_detail.asp');
    expect(url.searchParams.get('id')).toBe('900001');
    expect((call[1] as RequestInit).method).toBe('GET');
  });

  it('maps 401 and 403 to SESSION_EXPIRED without retrying', async () => {
    for (const status of [401, 403]) {
      const fakeFetch = vi.fn(async () => new Response('login', { status })) as unknown as typeof fetch;
      const client = createCargoTrackPortalClient(baseConfig(), { fetchImpl: fakeFetch, sleep: noSleep });
      const result = await client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' });
      expect(result).toEqual({ ok: false, error: 'CARGOTRACK_PORTAL_SESSION_EXPIRED', status });
      expect(fakeFetch).toHaveBeenCalledTimes(1);
    }
  });

  it('retries 429/503 with backoff and returns RATE_LIMITED after max attempts', async () => {
    const fakeFetch = vi
      .fn()
      .mockImplementation(async () => new Response('busy', { status: 429 })) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const client = createCargoTrackPortalClient(baseConfig({ retryBaseDelayMs: 10 }), {
      fetchImpl: fakeFetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const result = await client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' });
    expect(result).toEqual({ ok: false, error: 'CARGOTRACK_PORTAL_RATE_LIMITED', status: 429 });
    expect(fakeFetch).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([10, 20]);

    const transientFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response(listHtml, { status: 200 })) as unknown as typeof fetch;
    const okClient = createCargoTrackPortalClient(baseConfig(), { fetchImpl: transientFetch, sleep: noSleep });
    const ok = await okClient.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' });
    expect(ok.ok).toBe(true);
    expect(transientFetch).toHaveBeenCalledTimes(3);
  });

  it('timeout returns CARGOTRACK_PORTAL_TIMEOUT', async () => {
    const fakeFetch = vi.fn(
      (_input: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    ) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig({ timeoutMs: 20, minIntervalMs: 0 }), {
      fetchImpl: fakeFetch,
      sleep: noSleep,
    });
    const result = await client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' });
    expect(result).toEqual({ ok: false, error: 'CARGOTRACK_PORTAL_TIMEOUT' });
  });

  it('maps malformed HTML to CARGOTRACK_PORTAL_PARSE_ERROR', async () => {
    const fakeFetch = vi.fn(async () => new Response(malformedHtml, { status: 200 })) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig(), { fetchImpl: fakeFetch, sleep: noSleep });
    expect(await client.getWarehouseDetail('900001')).toEqual({
      ok: false,
      error: 'CARGOTRACK_PORTAL_PARSE_ERROR',
    });
  });

  it('serializes concurrent requests and keeps at least the minimum spacing', async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const starts: number[] = [];
    let active = 0;
    let maxActive = 0;
    const fakeFetch = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      starts.push(clock);
      await Promise.resolve();
      active -= 1;
      return new Response(listHtml, { status: 200 });
    }) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig({ minIntervalMs: 1500 }), {
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    const [first, second] = await Promise.all([
      client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' }),
      client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0002' }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(maxActive).toBe(1);
    expect(starts).toEqual([0, 1500]);
    expect(sleeps).toEqual([1500]);
  });

  it('top-level concurrent calls share one scheduler and keep minimum spacing', async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const starts: number[] = [];
    let active = 0;
    let maxActive = 0;
    const fakeFetch = vi.fn(async (input: unknown) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      starts.push(clock);
      await Promise.resolve();
      active -= 1;
      const url = String(input);
      return new Response(url.includes('whs_detail.asp') ? detailHtml : listHtml, { status: 200 });
    }) as unknown as typeof fetch;
    const config = baseConfig({ minIntervalMs: 1500 });
    const deps = {
      fetchImpl: fakeFetch,
      now: () => clock,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        clock += ms;
      },
    };

    const [first, second] = await Promise.all([
      searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' }, { config, deps }),
      getWarehouseDetail('900001', { config, deps }),
    ]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(maxActive).toBe(1);
    expect(starts).toEqual([0, 1500]);
    expect(sleeps).toEqual([1500]);
  });
});

describe('CargoTrack portal logger', () => {
  it('redacts cookies, authorization, tokens and sensitive text', () => {
    const sanitized = sanitizeLogMetadata({
      operation: 'searchWarehouse',
      status: 200,
      Cookie: 'SYNTH_COOKIE=synthetic-value',
      nested: { authorization: 'Bearer synthetic-token', token: 'secret', ok: 'visible' },
    });
    expect(sanitized).toEqual({
      operation: 'searchWarehouse',
      status: 200,
      Cookie: '[REDACTED]',
      nested: { authorization: '[REDACTED]', token: '[REDACTED]', ok: 'visible' },
    });
    expect(redactSensitiveText('Cookie: SYNTH_COOKIE=synthetic-value; Authorization: Bearer x')).not.toContain('synthetic-value');
    expect(redactSensitiveText('Cookie: SYNTH_COOKIE=synthetic-value; Authorization: Bearer x')).toContain('[REDACTED]');
  });

  it('client logs never include the configured cookie', async () => {
    const lines: unknown[] = [];
    const sink = { info: (m: unknown) => lines.push(m), warn: (m: unknown) => lines.push(m), error: (m: unknown) => lines.push(m) };
    const fakeFetch = vi.fn(async () => new Response('nope', { status: 503 })) as unknown as typeof fetch;
    const client = createCargoTrackPortalClient(baseConfig({ cookie: 'SYNTH_COOKIE=very-secret-cookie' }), {
      fetchImpl: fakeFetch,
      sleep: noSleep,
      logger: createPortalLogger(sink),
    });
    await client.searchWarehouse({ trackingNumber: 'SYNTH-TRK-0001' });
    expect(JSON.stringify(lines)).not.toContain('very-secret-cookie');
  });
});
