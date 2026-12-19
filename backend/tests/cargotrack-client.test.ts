import { describe, expect, it, vi } from 'vitest';
import {
  buildCargoTrackUrl,
  fetchCargoTrackTracking,
  mapCargoTrackStatus,
  parseCargoTrackXml,
  type CargoTrackConfig,
} from '../src/integrations/cargotrack-client.js';

const config: CargoTrackConfig = {
  baseUrl: 'https://gc.cargotrack.net/appl2.0/auto/api.asp',
  apiKey: 'TEST123456',
  agentId: 'AGENT1',
  allowScrapeFallback: false,
  nodeEnv: 'production',
};

const xml = `<?xml version="1.0"?>
<xml xmlns="urn:cargo">
  <shipment>
    <event>
      <ref>PJ-AIR-00001</ref>
      <date>2026-12-19 10:00:00</date>
      <code>14</code>
      <description>En Tránsito</description>
      <pod>0</pod>
    </event>
    <event>
      <ref>PJ-AIR-00001</ref>
      <date>2026-12-19 11:00:00</date>
      <code>15</code>
      <description>Llegó al País de Destino</description>
      <pod></pod>
    </event>
  </shipment>
</xml>`;

describe('CargoTrack client', () => {
  it('builds a tracking URL with api_key, api_action=track, class and reference', () => {
    const url = new URL(buildCargoTrackUrl(config, { className: 'tracking', reference: 'TBA 123/ABC' }));
    expect(url.origin + url.pathname).toBe('https://gc.cargotrack.net/appl2.0/auto/api.asp');
    expect(url.searchParams.get('api_key')).toBe('TEST123456');
    expect(url.searchParams.get('api_action')).toBe('track');
    expect(url.searchParams.get('class')).toBe('tracking');
    expect(url.searchParams.get('reference')).toBe('TBA 123/ABC');
    expect(() => buildCargoTrackUrl({ ...config, baseUrl: 'http://gc.cargotrack.net/appl2.0/auto/api.asp' }, { className: 'tracking', reference: 'x' })).toThrow();
    expect(() => buildCargoTrackUrl({ ...config, baseUrl: 'https://evil.example/api.asp' }, { className: 'tracking', reference: 'x' })).toThrow();
    expect(() => buildCargoTrackUrl({ ...config, apiKey: '' }, { className: 'tracking', reference: 'x' })).toThrow();
  });

  it('parses normalized events and maps official CargoTrack codes', () => {
    expect(parseCargoTrackXml(xml)).toEqual([
      { ref: 'PJ-AIR-00001', date: '2026-12-19 10:00:00', code: '14', description: 'En Tránsito', pod: '0' },
      { ref: 'PJ-AIR-00001', date: '2026-12-19 11:00:00', code: '15', description: 'Llegó al País de Destino', pod: null },
    ]);
    expect(mapCargoTrackStatus('1')).toBe('REGISTRADO');
    expect(mapCargoTrackStatus('4')).toBe('EN_BODEGA_MIAMI');
    expect(mapCargoTrackStatus('14')).toBe('EN_TRANSITO');
    expect(mapCargoTrackStatus('15')).toBe('EN_PAIS_DESTINO');
    expect(mapCargoTrackStatus('18')).toBe('ENTREGADO');
    expect(mapCargoTrackStatus('99')).toBeNull();
  });

  it('fetches and parses XML with an injectable fetch', async () => {
    const fakeFetch = vi.fn(async () => new Response(xml, { status: 200 })) as unknown as typeof fetch;
    const result = await fetchCargoTrackTracking(config, { className: 'tracking', reference: 'PJ-AIR-00001' }, fakeFetch);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.events).toHaveLength(2);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it('returns structured errors for missing configuration, HTTP failure and invalid XML', async () => {
    expect(await fetchCargoTrackTracking({ ...config, apiKey: '' }, { className: 'tracking', reference: 'x' })).toEqual({ ok: false, error: 'NOT_CONFIGURED' });
    const failFetch = vi.fn(async () => new Response('error', { status: 503 })) as unknown as typeof fetch;
    expect(await fetchCargoTrackTracking(config, { className: 'tracking', reference: 'x' }, failFetch)).toEqual({ ok: false, error: 'CARGOTRACK_HTTP_ERROR' });
    const badFetch = vi.fn(async () => new Response('<not-xml', { status: 200 })) as unknown as typeof fetch;
    expect(await fetchCargoTrackTracking(config, { className: 'tracking', reference: 'x' }, badFetch)).toEqual({ ok: false, error: 'CARGOTRACK_XML_PARSE_ERROR' });
  });

  it('uses scrape fallback only in development when explicitly enabled', async () => {
    const html = '<html><body><p>Estado: En Tránsito</p><p>WR-448912 AWB-12345 Peso 2.50</p></body></html>';
    const prodFetch = vi.fn(async () => new Response('', { status: 500 })) as unknown as typeof fetch;
    const prod = await fetchCargoTrackTracking({ ...config, allowScrapeFallback: true, nodeEnv: 'production' }, { className: 'tracking', reference: 'WR-448912' }, prodFetch);
    expect(prod).toEqual({ ok: false, error: 'CARGOTRACK_HTTP_ERROR' });
    expect(prodFetch).toHaveBeenCalledTimes(1);

    const devFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(new Response(html, { status: 200 })) as unknown as typeof fetch;
    const dev = await fetchCargoTrackTracking({ ...config, allowScrapeFallback: true, nodeEnv: 'development' }, { className: 'tracking', reference: 'WR-448912' }, devFetch);
    expect(dev.ok).toBe(true);
    expect(devFetch).toHaveBeenCalledTimes(2);
    const secondUrl = String((devFetch as unknown as { mock: { calls: unknown[][] } }).mock.calls[1][0]);
    expect(secondUrl).toContain('/m/track.asp');
  });
});
